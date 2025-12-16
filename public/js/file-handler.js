/**
 * File Chunking and Assembly Handler
 * شبكة الملفات البشرية - Human CDN
 */

class FileHandler {
    constructor() {
        this.CHUNK_SIZE = 64 * 1024; // 64KB chunks
        this.MAX_BUFFER_SIZE = 16 * 1024 * 1024; // 16MB buffer threshold
    }

    // Get file info for sharing
    getFileInfo(file) {
        return {
            name: file.name,
            size: file.size,
            type: file.type || 'application/octet-stream',
            lastModified: file.lastModified,
            totalChunks: Math.ceil(file.size / this.CHUNK_SIZE)
        };
    }

    // Read file as chunks (generator for memory efficiency)
    async *readFileChunks(file, startChunk = 0) {
        const totalChunks = Math.ceil(file.size / this.CHUNK_SIZE);

        for (let i = startChunk; i < totalChunks; i++) {
            const start = i * this.CHUNK_SIZE;
            const end = Math.min(start + this.CHUNK_SIZE, file.size);
            const chunk = file.slice(start, end);

            const arrayBuffer = await this._readBlobAsArrayBuffer(chunk);
            yield {
                index: i,
                data: arrayBuffer,
                isLast: i === totalChunks - 1
            };
        }
    }

    // Read blob as ArrayBuffer
    _readBlobAsArrayBuffer(blob) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(reader.error);
            reader.readAsArrayBuffer(blob);
        });
    }

    // Create a file sender that manages flow control
    createFileSender(file, webrtc, options = {}) {
        const self = this;
        const fileInfo = this.getFileInfo(file);
        let isCancelled = false;
        let isPaused = false;
        let currentChunk = options.startChunk || 0;
        let bytesSent = currentChunk * this.CHUNK_SIZE;

        const sender = {
            fileInfo,

            async start(onProgress, onComplete, onError) {
                try {
                    // Send file info first
                    webrtc.sendControlMessage({
                        type: 'file-start',
                        ...fileInfo
                    });

                    // Wait for receiver ready
                    await new Promise(resolve => setTimeout(resolve, 100));

                    // Send chunks
                    for await (const chunk of self.readFileChunks(file, currentChunk)) {
                        if (isCancelled) {
                            throw new Error('Transfer cancelled');
                        }

                        while (isPaused) {
                            await new Promise(resolve => setTimeout(resolve, 100));
                        }

                        // Flow control - wait if buffer is full
                        while (webrtc.getBufferedAmount() > self.MAX_BUFFER_SIZE) {
                            await new Promise(resolve => setTimeout(resolve, 50));
                        }

                        // Send chunk header
                        webrtc.sendControlMessage({
                            type: 'chunk-header',
                            index: chunk.index,
                            size: chunk.data.byteLength,
                            isLast: chunk.isLast
                        });

                        // Send chunk data
                        webrtc.sendBinaryData(chunk.data);

                        currentChunk = chunk.index + 1;
                        bytesSent += chunk.data.byteLength;

                        if (onProgress) {
                            onProgress({
                                chunkIndex: chunk.index,
                                totalChunks: fileInfo.totalChunks,
                                bytesSent,
                                totalBytes: file.size,
                                percent: (bytesSent / file.size) * 100
                            });
                        }
                    }

                    // Send completion message
                    webrtc.sendControlMessage({
                        type: 'file-complete',
                        totalChunks: fileInfo.totalChunks,
                        totalSize: file.size
                    });

                    if (onComplete) {
                        onComplete();
                    }
                } catch (error) {
                    if (onError) {
                        onError(error);
                    }
                }
            },

            pause() {
                isPaused = true;
            },

            resume() {
                isPaused = false;
            },

            cancel() {
                isCancelled = true;
            },

            getProgress() {
                return {
                    currentChunk,
                    bytesSent,
                    percent: (bytesSent / file.size) * 100
                };
            }
        };

        return sender;
    }

    // Create a file receiver that assembles chunks
    createFileReceiver(storage, sessionId) {
        const self = this;
        let fileInfo = null;
        let receivedChunks = new Map();
        let expectedChunkIndex = 0;
        let bytesReceived = 0;
        let pendingChunkHeader = null;

        const receiver = {
            handlers: {},

            on(event, handler) {
                if (!this.handlers[event]) {
                    this.handlers[event] = [];
                }
                this.handlers[event].push(handler);
            },

            _emit(event, data) {
                if (this.handlers[event]) {
                    this.handlers[event].forEach(h => h(data));
                }
            },

            async init() {
                // Check for existing session data for resume
                const existingSession = await storage.getSession(sessionId);
                if (existingSession && existingSession.fileInfo) {
                    fileInfo = existingSession.fileInfo;
                    const lastChunk = await storage.getLastReceivedChunkIndex(sessionId);
                    if (lastChunk >= 0) {
                        expectedChunkIndex = lastChunk + 1;
                        bytesReceived = expectedChunkIndex * self.CHUNK_SIZE;
                        this._emit('resume', { lastChunk, fileInfo });
                    }
                }
                return expectedChunkIndex;
            },

            handleControlMessage(message) {
                switch (message.type) {
                    case 'file-start':
                        fileInfo = {
                            name: message.name,
                            size: message.size,
                            type: message.type,
                            totalChunks: message.totalChunks
                        };

                        // Save session info
                        storage.saveSession({
                            sessionId,
                            fileInfo,
                            createdAt: Date.now()
                        });

                        this._emit('fileInfo', fileInfo);
                        break;

                    case 'chunk-header':
                        pendingChunkHeader = message;
                        break;

                    case 'file-complete':
                        this._emit('complete', { fileInfo });
                        break;
                }
            },

            async handleBinaryData(data) {
                if (!pendingChunkHeader) {
                    console.error('Received binary data without chunk header');
                    return;
                }

                const header = pendingChunkHeader;
                pendingChunkHeader = null;

                // Store chunk
                receivedChunks.set(header.index, new Uint8Array(data));

                // Also save to IndexedDB for resume capability
                await storage.saveChunk(sessionId, header.index, new Uint8Array(data));

                bytesReceived += data.byteLength;

                this._emit('progress', {
                    chunkIndex: header.index,
                    totalChunks: fileInfo ? fileInfo.totalChunks : 0,
                    bytesReceived,
                    totalBytes: fileInfo ? fileInfo.size : 0,
                    percent: fileInfo ? (bytesReceived / fileInfo.size) * 100 : 0
                });
            },

            async assembleFile() {
                if (!fileInfo) {
                    throw new Error('No file info available');
                }

                // Get all chunks from memory or storage
                let chunks = [];

                if (receivedChunks.size === fileInfo.totalChunks) {
                    // Use in-memory chunks
                    for (let i = 0; i < fileInfo.totalChunks; i++) {
                        chunks.push(receivedChunks.get(i));
                    }
                } else {
                    // Load from storage (for resumed downloads)
                    const storedChunks = await storage.getAllChunks(sessionId);
                    chunks = storedChunks.map(c => c.data);
                }

                // Create blob from chunks
                const blob = new Blob(chunks, { type: fileInfo.type });

                // Clean up storage
                await storage.deleteSession(sessionId);

                return {
                    blob,
                    fileName: fileInfo.name,
                    fileSize: fileInfo.size,
                    fileType: fileInfo.type
                };
            },

            getFileInfo() {
                return fileInfo;
            },

            getProgress() {
                return {
                    bytesReceived,
                    totalBytes: fileInfo ? fileInfo.size : 0,
                    percent: fileInfo ? (bytesReceived / fileInfo.size) * 100 : 0
                };
            }
        };

        return receiver;
    }

    // Create download link
    createDownloadLink(blob, fileName) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        return { url, element: a };
    }

    // Trigger download
    downloadBlob(blob, fileName) {
        const { url, element } = this.createDownloadLink(blob, fileName);
        document.body.appendChild(element);
        element.click();
        document.body.removeChild(element);
        URL.revokeObjectURL(url);
    }

    // Format file size
    formatFileSize(bytes) {
        if (bytes === 0) return '0 B';
        const k = 1024;
        const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
    }
}

// Global instance
window.FileHandler = FileHandler;
