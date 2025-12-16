/**
 * Main Vue.js Application
 * شبكة الملفات البشرية - Human CDN
 */

const { createApp, ref, computed, onMounted, onUnmounted, watch, nextTick } = Vue;


const app = createApp({
    setup() {
        // Core state
        const mode = ref(null); // 'sender' | 'receiver' | null
        const sessionId = ref(null);
        const isConnecting = ref(false);
        const isDragging = ref(false);
        const isScanning = ref(false);
        const manualSessionId = ref('');

        // File state
        const selectedFile = ref(null);
        const incomingFile = ref(null);
        const assembledFile = ref(null);

        // Transfer state
        const transferStatus = ref('idle'); // 'idle' | 'waiting' | 'connected' | 'transferring' | 'completed' | 'error'
        const bytesSent = ref(0);
        const bytesReceived = ref(0);
        const totalBytes = ref(0);

        // Toast notifications
        const toasts = ref([]);

        // Managers
        let storage = null;
        let signaling = null;
        let webrtc = null;
        let fileHandler = null;
        let qrHandler = null;
        let fileSender = null;
        let fileReceiver = null;

        // Computed
        const progressPercent = computed(() => {
            if (totalBytes.value === 0) return 0;
            const bytes = mode.value === 'sender' ? bytesSent.value : bytesReceived.value;
            return (bytes / totalBytes.value) * 100;
        });

        const statusText = computed(() => {
            const texts = {
                idle: 'جاهز',
                waiting: 'في انتظار الاتصال...',
                connected: 'متصل',
                transferring: 'جاري النقل...',
                completed: 'اكتمل النقل!',
                error: 'حدث خطأ'
            };
            return texts[transferStatus.value] || '';
        });

        // Initialize managers
        onMounted(async () => {
            fileHandler = new FileHandler();
            qrHandler = new QRHandler();
            storage = new StorageManager();

            try {
                await storage.init();
                await storage.cleanOldSessions();
            } catch (error) {
                console.error('Storage init error:', error);
            }

            // Check for join URL
            checkJoinUrl();
        });

        // Cleanup on unmount
        onUnmounted(() => {
            cleanup();
        });

        // Check if URL contains join session
        function checkJoinUrl() {
            const hash = window.location.hash;
            if (hash.includes('#join=')) {
                const match = hash.match(/#join=([a-zA-Z0-9-]+)/);
                if (match) {
                    mode.value = 'receiver';
                    joinSession(match[1]);
                    // Clear hash
                    history.replaceState(null, '', window.location.pathname);
                }
            }
        }

        // Mode selection
        function setMode(newMode) {
            mode.value = newMode;
        }

        // Go back
        function goBack() {
            cleanup();
            mode.value = null;
            sessionId.value = null;
            selectedFile.value = null;
            incomingFile.value = null;
            assembledFile.value = null;
            transferStatus.value = 'idle';
            bytesSent.value = 0;
            bytesReceived.value = 0;
            totalBytes.value = 0;
        }

        // Cleanup connections
        function cleanup() {
            if (qrHandler) {
                qrHandler.stopScanning();
            }
            if (webrtc) {
                webrtc.close();
                webrtc = null;
            }
            if (signaling) {
                signaling.disconnect();
                signaling = null;
            }
        }

        // === SENDER FUNCTIONS ===

        // Handle file selection
        function handleFileSelect(event) {
            const file = event.target.files?.[0];
            if (file) {
                selectedFile.value = file;
            }
        }

        // Handle file drop
        function handleFileDrop(event) {
            isDragging.value = false;
            const file = event.dataTransfer.files?.[0];
            if (file) {
                selectedFile.value = file;
            }
        }

        // Clear selected file
        function clearFile() {
            selectedFile.value = null;
        }

        // Start sharing process
        async function startSharing() {
            if (!selectedFile.value) return;

            isConnecting.value = true;
            transferStatus.value = 'waiting';

            try {
                // Initialize signaling
                signaling = new SignalingClient();
                await signaling.connect();

                // Create session
                const fileInfo = fileHandler.getFileInfo(selectedFile.value);
                const newSessionId = await signaling.createSession(fileInfo);
                sessionId.value = newSessionId;

                // Wait for Vue to render the QR canvas element
                await nextTick();

                // Small delay to ensure DOM is fully ready
                await new Promise(resolve => setTimeout(resolve, 50));

                // Generate QR code
                await qrHandler.generateQRCode(newSessionId, 'qr-container');

                showToast('تم إنشاء رمز المشاركة', 'success');

                // Set up signaling handlers
                signaling.on('peer-joined', async () => {
                    showToast('انضم مستلم!', 'info');
                    await initSenderWebRTC();
                });

                signaling.on('peer-disconnected', () => {
                    transferStatus.value = 'error';
                    showToast('انقطع الاتصال بالمستلم', 'error');
                });

            } catch (error) {
                console.error('Error starting sharing:', error);
                transferStatus.value = 'error';
                showToast('حدث خطأ في إنشاء الجلسة', 'error');
            } finally {
                isConnecting.value = false;
            }
        }

        // Initialize WebRTC as sender
        async function initSenderWebRTC() {
            webrtc = new WebRTCManager(signaling);

            webrtc.on('connected', () => {
                transferStatus.value = 'connected';
            });

            webrtc.on('channelOpen', () => {
                startFileTransfer();
            });

            webrtc.on('disconnected', () => {
                if (transferStatus.value !== 'completed') {
                    transferStatus.value = 'error';
                    showToast('انقطع الاتصال', 'error');
                }
            });

            webrtc.on('controlMessage', (message) => {
                if (message.type === 'resume-request') {
                    // Handle resume - receiver wants to resume from specific chunk
                    if (fileSender) {
                        fileSender.cancel();
                    }
                    startFileTransfer(message.lastChunkIndex + 1);
                }
            });

            await webrtc.initAsSender();
        }

        // Start file transfer
        function startFileTransfer(startChunk = 0) {
            transferStatus.value = 'transferring';
            totalBytes.value = selectedFile.value.size;
            bytesSent.value = startChunk * fileHandler.CHUNK_SIZE;

            fileSender = fileHandler.createFileSender(selectedFile.value, webrtc, { startChunk });

            fileSender.start(
                // Progress callback
                (progress) => {
                    bytesSent.value = progress.bytesSent;
                },
                // Complete callback
                () => {
                    transferStatus.value = 'completed';
                    showToast('تم نقل الملف بنجاح!', 'success');
                },
                // Error callback
                (error) => {
                    console.error('Transfer error:', error);
                    transferStatus.value = 'error';
                    showToast('حدث خطأ في النقل', 'error');
                }
            );
        }

        // === RECEIVER FUNCTIONS ===

        // Toggle QR scanner
        async function toggleScanner() {
            if (isScanning.value) {
                qrHandler.stopScanning();
                isScanning.value = false;
            } else {
                try {
                    isScanning.value = true;
                    await qrHandler.startScanning(
                        'scanner-video',
                        (scannedSessionId) => {
                            isScanning.value = false;
                            joinSession(scannedSessionId);
                        },
                        (error) => {
                            isScanning.value = false;
                            showToast('لا يمكن الوصول إلى الكاميرا', 'error');
                        }
                    );
                } catch (error) {
                    isScanning.value = false;
                    showToast('لا يمكن الوصول إلى الكاميرا', 'error');
                }
            }
        }

        // Join session manually
        function joinManually() {
            if (manualSessionId.value) {
                joinSession(manualSessionId.value.trim());
            }
        }

        // Join an existing session
        async function joinSession(targetSessionId) {
            isConnecting.value = true;
            transferStatus.value = 'waiting';

            try {
                // Initialize signaling
                signaling = new SignalingClient();
                await signaling.connect();

                // Join session
                const result = await signaling.joinSession(targetSessionId);
                sessionId.value = targetSessionId;

                if (result.fileInfo) {
                    incomingFile.value = result.fileInfo;
                    totalBytes.value = result.fileInfo.size;
                }

                // Set up signaling handlers
                signaling.on('file-info', (data) => {
                    incomingFile.value = data.payload;
                    totalBytes.value = data.payload.size;
                });

                signaling.on('peer-disconnected', () => {
                    if (transferStatus.value !== 'completed') {
                        transferStatus.value = 'error';
                        showToast('انقطع الاتصال بالمرسل', 'error');
                    }
                });

                // Initialize WebRTC as receiver
                await initReceiverWebRTC();

                showToast('تم الاتصال بالجلسة', 'success');

            } catch (error) {
                console.error('Error joining session:', error);
                transferStatus.value = 'error';
                showToast(error.message || 'فشل الانضمام للجلسة', 'error');
            } finally {
                isConnecting.value = false;
            }
        }

        // Initialize WebRTC as receiver
        async function initReceiverWebRTC() {
            webrtc = new WebRTCManager(signaling);

            // Create file receiver
            fileReceiver = fileHandler.createFileReceiver(storage, sessionId.value);

            // Check for resume
            const lastChunk = await fileReceiver.init();

            fileReceiver.on('resume', (data) => {
                showToast(`استئناف التحميل من القطعة ${data.lastChunk + 1}`, 'info');
                bytesReceived.value = (data.lastChunk + 1) * fileHandler.CHUNK_SIZE;
            });

            fileReceiver.on('fileInfo', (info) => {
                incomingFile.value = info;
                totalBytes.value = info.size;
            });

            fileReceiver.on('progress', (progress) => {
                bytesReceived.value = progress.bytesReceived;
            });

            fileReceiver.on('complete', async () => {
                transferStatus.value = 'completed';
                showToast('اكتمل تحميل الملف!', 'success');

                // Assemble file
                try {
                    assembledFile.value = await fileReceiver.assembleFile();
                } catch (error) {
                    console.error('Error assembling file:', error);
                    showToast('خطأ في تجميع الملف', 'error');
                }
            });

            webrtc.on('connected', () => {
                transferStatus.value = 'connected';
            });

            webrtc.on('channelOpen', () => {
                transferStatus.value = 'transferring';

                // Request resume if needed
                if (lastChunk > 0) {
                    webrtc.sendControlMessage({
                        type: 'resume-request',
                        lastChunkIndex: lastChunk - 1
                    });
                }
            });

            webrtc.on('controlMessage', (message) => {
                fileReceiver.handleControlMessage(message);
            });

            webrtc.on('binaryData', (data) => {
                fileReceiver.handleBinaryData(data);
            });

            webrtc.on('disconnected', () => {
                if (transferStatus.value !== 'completed') {
                    transferStatus.value = 'error';
                    showToast('انقطع الاتصال', 'error');
                }
            });

            await webrtc.initAsReceiver();
        }

        // Download assembled file
        function downloadFile() {
            if (assembledFile.value) {
                fileHandler.downloadBlob(
                    assembledFile.value.blob,
                    assembledFile.value.fileName
                );
            }
        }

        // === UTILITY FUNCTIONS ===

        // Format file size
        function formatFileSize(bytes) {
            if (!bytes) return '0 B';
            const k = 1024;
            const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
            const i = Math.floor(Math.log(bytes) / Math.log(k));
            return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
        }

        // Show toast notification
        function showToast(message, type = 'info') {
            const id = Date.now();
            toasts.value.push({ id, message, type });

            setTimeout(() => {
                toasts.value = toasts.value.filter(t => t.id !== id);
            }, 4000);
        }

        return {
            // State
            mode,
            sessionId,
            isConnecting,
            isDragging,
            isScanning,
            manualSessionId,
            selectedFile,
            incomingFile,
            transferStatus,
            bytesSent,
            bytesReceived,
            totalBytes,
            toasts,

            // Computed
            progressPercent,
            statusText,

            // Methods
            setMode,
            goBack,
            handleFileSelect,
            handleFileDrop,
            clearFile,
            startSharing,
            toggleScanner,
            joinManually,
            downloadFile,
            formatFileSize
        };
    }
});

app.mount('#app');
