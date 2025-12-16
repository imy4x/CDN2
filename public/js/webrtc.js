/**
 * WebRTC Connection Manager
 * شبكة الملفات البشرية - Human CDN
 */

class WebRTCManager {
    constructor(signaling) {
        this.signaling = signaling;
        this.peerConnection = null;
        this.dataChannel = null;
        this.handlers = {};

        // ICE Servers (STUN for NAT traversal)
        this.config = {
            iceServers: [
                { urls: 'stun:stun.l.google.com:19302' },
                { urls: 'stun:stun1.l.google.com:19302' },
                { urls: 'stun:stun2.l.google.com:19302' }
            ]
        };

        // Set up signaling handlers
        this._setupSignalingHandlers();
    }

    // Initialize as sender (creates offer)
    async initAsSender() {
        this._createPeerConnection();

        // Create data channel
        this.dataChannel = this.peerConnection.createDataChannel('fileTransfer', {
            ordered: true
        });

        this._setupDataChannel(this.dataChannel);

        // Create and send offer
        const offer = await this.peerConnection.createOffer();
        await this.peerConnection.setLocalDescription(offer);

        this.signaling.sendOffer(offer);
        console.log('SDP Offer sent');
    }

    // Initialize as receiver (waits for offer)
    async initAsReceiver() {
        this._createPeerConnection();

        // Wait for data channel from sender
        this.peerConnection.ondatachannel = (event) => {
            console.log('Data channel received');
            this.dataChannel = event.channel;
            this._setupDataChannel(this.dataChannel);
        };
    }

    // Create RTCPeerConnection
    _createPeerConnection() {
        this.peerConnection = new RTCPeerConnection(this.config);

        // Handle ICE candidates
        this.peerConnection.onicecandidate = (event) => {
            if (event.candidate) {
                this.signaling.sendIceCandidate(event.candidate);
            }
        };

        // Monitor connection state
        this.peerConnection.onconnectionstatechange = () => {
            const state = this.peerConnection.connectionState;
            console.log('Connection state:', state);
            this._emit('connectionStateChange', state);

            if (state === 'connected') {
                this._emit('connected');
            } else if (state === 'disconnected' || state === 'failed') {
                this._emit('disconnected');
            }
        };

        // Monitor ICE connection state
        this.peerConnection.oniceconnectionstatechange = () => {
            const state = this.peerConnection.iceConnectionState;
            console.log('ICE connection state:', state);
            this._emit('iceStateChange', state);
        };
    }

    // Set up data channel handlers
    _setupDataChannel(channel) {
        channel.binaryType = 'arraybuffer';

        channel.onopen = () => {
            console.log('Data channel open');
            this._emit('channelOpen');
        };

        channel.onclose = () => {
            console.log('Data channel closed');
            this._emit('channelClose');
        };

        channel.onerror = (error) => {
            console.error('Data channel error:', error);
            this._emit('channelError', error);
        };

        channel.onmessage = (event) => {
            this._handleMessage(event.data);
        };
    }

    // Set up signaling handlers
    _setupSignalingHandlers() {
        // Handle incoming offer (receiver)
        this.signaling.on('offer', async (data) => {
            console.log('Received SDP Offer');
            try {
                await this.peerConnection.setRemoteDescription(new RTCSessionDescription(data.payload));

                const answer = await this.peerConnection.createAnswer();
                await this.peerConnection.setLocalDescription(answer);

                this.signaling.sendAnswer(answer);
                console.log('SDP Answer sent');
            } catch (error) {
                console.error('Error handling offer:', error);
                this._emit('error', error);
            }
        });

        // Handle incoming answer (sender)
        this.signaling.on('answer', async (data) => {
            console.log('Received SDP Answer');
            try {
                await this.peerConnection.setRemoteDescription(new RTCSessionDescription(data.payload));
            } catch (error) {
                console.error('Error handling answer:', error);
                this._emit('error', error);
            }
        });

        // Handle incoming ICE candidates
        this.signaling.on('ice-candidate', async (data) => {
            try {
                if (data.payload) {
                    await this.peerConnection.addIceCandidate(new RTCIceCandidate(data.payload));
                }
            } catch (error) {
                console.error('Error adding ICE candidate:', error);
            }
        });
    }

    // Handle incoming data channel messages
    _handleMessage(data) {
        if (typeof data === 'string') {
            // Control message (JSON)
            try {
                const message = JSON.parse(data);
                this._emit('controlMessage', message);
            } catch (error) {
                console.error('Error parsing control message:', error);
            }
        } else {
            // Binary data (file chunk)
            this._emit('binaryData', data);
        }
    }

    // Send control message
    sendControlMessage(message) {
        if (this.dataChannel && this.dataChannel.readyState === 'open') {
            this.dataChannel.send(JSON.stringify(message));
        }
    }

    // Send binary data
    sendBinaryData(data) {
        if (this.dataChannel && this.dataChannel.readyState === 'open') {
            this.dataChannel.send(data);
        }
    }

    // Get buffered amount
    getBufferedAmount() {
        return this.dataChannel ? this.dataChannel.bufferedAmount : 0;
    }

    // Check if channel is open
    isChannelOpen() {
        return this.dataChannel && this.dataChannel.readyState === 'open';
    }

    // Event handling
    on(event, handler) {
        if (!this.handlers[event]) {
            this.handlers[event] = [];
        }
        this.handlers[event].push(handler);
        return () => this.off(event, handler);
    }

    off(event, handler) {
        if (this.handlers[event]) {
            this.handlers[event] = this.handlers[event].filter(h => h !== handler);
        }
    }

    _emit(event, data) {
        if (this.handlers[event]) {
            this.handlers[event].forEach(handler => handler(data));
        }
    }

    // Close connection
    close() {
        if (this.dataChannel) {
            this.dataChannel.close();
            this.dataChannel = null;
        }
        if (this.peerConnection) {
            this.peerConnection.close();
            this.peerConnection = null;
        }
    }
}

// Global instance
window.WebRTCManager = WebRTCManager;
