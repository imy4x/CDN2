/**
 * WebSocket Signaling Client
 * شبكة الملفات البشرية - Human CDN
 */

class SignalingClient {
    constructor() {
        this.ws = null;
        this.sessionId = null;
        this.role = null;
        this.handlers = {};
        this.reconnectAttempts = 0;
        this.maxReconnectAttempts = 5;
        this.reconnectDelay = 1000;
    }

    // Get WebSocket URL based on current location
    getServerUrl() {
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const host = window.location.host;
        return `${protocol}//${host}`;
    }

    // Connect to signaling server
    connect() {
        return new Promise((resolve, reject) => {
            const url = this.getServerUrl();
            console.log('Connecting to signaling server:', url);

            this.ws = new WebSocket(url);

            this.ws.onopen = () => {
                console.log('Connected to signaling server');
                this.reconnectAttempts = 0;
                resolve();
            };

            this.ws.onerror = (error) => {
                console.error('WebSocket error:', error);
                reject(error);
            };

            this.ws.onclose = (event) => {
                console.log('WebSocket closed:', event.code, event.reason);
                this._handleDisconnect();
            };

            this.ws.onmessage = (event) => {
                try {
                    const message = JSON.parse(event.data);
                    this._handleMessage(message);
                } catch (error) {
                    console.error('Error parsing message:', error);
                }
            };
        });
    }

    // Create a new sharing session (for sender)
    createSession(fileInfo) {
        return new Promise((resolve, reject) => {
            this.role = 'sender';

            this.once('session-created', (data) => {
                this.sessionId = data.sessionId;
                resolve(data.sessionId);
            });

            this.once('error', (data) => {
                reject(new Error(data.message));
            });

            this.send({
                type: 'create-session',
                payload: { fileInfo }
            });
        });
    }

    // Join an existing session (for receiver)
    joinSession(sessionId) {
        return new Promise((resolve, reject) => {
            this.role = 'receiver';
            this.sessionId = sessionId;

            this.once('session-joined', (data) => {
                resolve(data);
            });

            this.once('error', (data) => {
                reject(new Error(data.message));
            });

            this.send({
                type: 'join-session',
                sessionId: sessionId
            });
        });
    }

    // Send SDP Offer
    sendOffer(offer) {
        this.send({
            type: 'offer',
            sessionId: this.sessionId,
            payload: offer
        });
    }

    // Send SDP Answer
    sendAnswer(answer) {
        this.send({
            type: 'answer',
            sessionId: this.sessionId,
            payload: answer
        });
    }

    // Send ICE Candidate
    sendIceCandidate(candidate) {
        this.send({
            type: 'ice-candidate',
            sessionId: this.sessionId,
            payload: candidate
        });
    }

    // Send file info to receiver
    sendFileInfo(fileInfo) {
        this.send({
            type: 'file-info',
            sessionId: this.sessionId,
            payload: fileInfo
        });
    }

    // Send resume request
    sendResumeRequest(lastChunkIndex) {
        this.send({
            type: 'resume-request',
            sessionId: this.sessionId,
            payload: { lastChunkIndex }
        });
    }

    // Send resume response
    sendResumeResponse(startFromChunk) {
        this.send({
            type: 'resume-response',
            sessionId: this.sessionId,
            payload: { startFromChunk }
        });
    }

    // Register event handler
    on(type, handler) {
        if (!this.handlers[type]) {
            this.handlers[type] = [];
        }
        this.handlers[type].push(handler);
        return () => this.off(type, handler);
    }

    // Register one-time event handler
    once(type, handler) {
        const wrapper = (data) => {
            this.off(type, wrapper);
            handler(data);
        };
        this.on(type, wrapper);
    }

    // Remove event handler
    off(type, handler) {
        if (this.handlers[type]) {
            this.handlers[type] = this.handlers[type].filter(h => h !== handler);
        }
    }

    // Send message to server
    send(message) {
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            this.ws.send(JSON.stringify(message));
        } else {
            console.error('WebSocket not connected');
        }
    }

    // Close connection
    disconnect() {
        if (this.ws) {
            this.ws.close();
            this.ws = null;
        }
        this.sessionId = null;
        this.role = null;
    }

    // Handle incoming messages
    _handleMessage(message) {
        const { type, ...data } = message;

        // Emit to registered handlers
        if (this.handlers[type]) {
            this.handlers[type].forEach(handler => handler(data));
        }

        // Also emit to generic message handler
        if (this.handlers['message']) {
            this.handlers['message'].forEach(handler => handler(message));
        }
    }

    // Handle disconnection
    _handleDisconnect() {
        if (this.handlers['disconnected']) {
            this.handlers['disconnected'].forEach(handler => handler());
        }
    }

    // Check if connected
    isConnected() {
        return this.ws && this.ws.readyState === WebSocket.OPEN;
    }
}

// Global instance
window.SignalingClient = SignalingClient;
