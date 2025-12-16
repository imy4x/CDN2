/**
 * IndexedDB Storage for Resumable Downloads
 * شبكة الملفات البشرية - Human CDN
 */

class StorageManager {
    constructor() {
        this.dbName = 'HumanCDN';
        this.dbVersion = 1;
        this.db = null;
    }

    async init() {
        return new Promise((resolve, reject) => {
            const request = indexedDB.open(this.dbName, this.dbVersion);

            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
                this.db = request.result;
                resolve(this.db);
            };

            request.onupgradeneeded = (event) => {
                const db = event.target.result;

                // Store for tracking download sessions
                if (!db.objectStoreNames.contains('sessions')) {
                    const sessionStore = db.createObjectStore('sessions', { keyPath: 'sessionId' });
                    sessionStore.createIndex('createdAt', 'createdAt');
                }

                // Store for received chunks
                if (!db.objectStoreNames.contains('chunks')) {
                    const chunkStore = db.createObjectStore('chunks', { keyPath: ['sessionId', 'index'] });
                    chunkStore.createIndex('sessionId', 'sessionId');
                }
            };
        });
    }

    // Session Management
    async saveSession(sessionData) {
        return this._transaction('sessions', 'readwrite', (store) => {
            return store.put({
                ...sessionData,
                updatedAt: Date.now()
            });
        });
    }

    async getSession(sessionId) {
        return this._transaction('sessions', 'readonly', (store) => {
            return store.get(sessionId);
        });
    }

    async deleteSession(sessionId) {
        // Delete session
        await this._transaction('sessions', 'readwrite', (store) => {
            return store.delete(sessionId);
        });

        // Delete all chunks for this session
        await this.clearChunks(sessionId);
    }

    // Chunk Management
    async saveChunk(sessionId, index, data) {
        return this._transaction('chunks', 'readwrite', (store) => {
            return store.put({
                sessionId,
                index,
                data,
                receivedAt: Date.now()
            });
        });
    }

    async getChunk(sessionId, index) {
        return this._transaction('chunks', 'readonly', (store) => {
            return store.get([sessionId, index]);
        });
    }

    async getReceivedChunkIndices(sessionId) {
        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction(['chunks'], 'readonly');
            const store = transaction.objectStore('chunks');
            const index = store.index('sessionId');
            const request = index.getAllKeys(IDBKeyRange.only(sessionId));

            request.onsuccess = () => {
                const indices = request.result.map(key => key[1]).sort((a, b) => a - b);
                resolve(indices);
            };
            request.onerror = () => reject(request.error);
        });
    }

    async getLastReceivedChunkIndex(sessionId) {
        const indices = await this.getReceivedChunkIndices(sessionId);
        return indices.length > 0 ? Math.max(...indices) : -1;
    }

    async getAllChunks(sessionId) {
        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction(['chunks'], 'readonly');
            const store = transaction.objectStore('chunks');
            const index = store.index('sessionId');
            const request = index.getAll(IDBKeyRange.only(sessionId));

            request.onsuccess = () => {
                const chunks = request.result.sort((a, b) => a.index - b.index);
                resolve(chunks);
            };
            request.onerror = () => reject(request.error);
        });
    }

    async clearChunks(sessionId) {
        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction(['chunks'], 'readwrite');
            const store = transaction.objectStore('chunks');
            const index = store.index('sessionId');
            const request = index.openCursor(IDBKeyRange.only(sessionId));

            request.onsuccess = (event) => {
                const cursor = event.target.result;
                if (cursor) {
                    cursor.delete();
                    cursor.continue();
                } else {
                    resolve();
                }
            };
            request.onerror = () => reject(request.error);
        });
    }

    // Utility for cleaning old sessions (older than 24 hours)
    async cleanOldSessions() {
        const maxAge = 24 * 60 * 60 * 1000; // 24 hours
        const cutoff = Date.now() - maxAge;

        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction(['sessions'], 'readwrite');
            const store = transaction.objectStore('sessions');
            const index = store.index('createdAt');
            const request = index.openCursor(IDBKeyRange.upperBound(cutoff));

            const sessionsToDelete = [];

            request.onsuccess = async (event) => {
                const cursor = event.target.result;
                if (cursor) {
                    sessionsToDelete.push(cursor.value.sessionId);
                    cursor.delete();
                    cursor.continue();
                } else {
                    // Clean up chunks for deleted sessions
                    for (const sessionId of sessionsToDelete) {
                        await this.clearChunks(sessionId);
                    }
                    resolve(sessionsToDelete.length);
                }
            };
            request.onerror = () => reject(request.error);
        });
    }

    // Helper for transactions
    _transaction(storeName, mode, callback) {
        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction([storeName], mode);
            const store = transaction.objectStore(storeName);
            const request = callback(store);

            if (request instanceof IDBRequest) {
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error);
            } else {
                transaction.oncomplete = () => resolve();
                transaction.onerror = () => reject(transaction.error);
            }
        });
    }
}

// Global instance
window.StorageManager = StorageManager;
