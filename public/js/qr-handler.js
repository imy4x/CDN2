/**
 * QR Code Generation and Scanning
 * شبكة الملفات البشرية - Human CDN
 */

class QRHandler {
    constructor() {
        this.videoStream = null;
        this.scanInterval = null;
        this.isScanning = false;
        this.qrCode = null;
    }

    // Generate QR code containing session info
    async generateQRCode(sessionId, containerId = 'qr-container') {
        const container = document.getElementById(containerId);
        if (!container) {
            throw new Error('QR container element not found');
        }

        // Clear previous QR code
        container.innerHTML = '';

        // Build the share URL
        const baseUrl = window.location.origin + window.location.pathname;
        const shareUrl = `${baseUrl}#join=${sessionId}`;

        // Generate QR code using qrcodejs library
        try {
            this.qrCode = new QRCode(container, {
                text: shareUrl,
                width: 200,
                height: 200,
                colorDark: '#000000',
                colorLight: '#ffffff',
                correctLevel: QRCode.CorrectLevel.M
            });

            return shareUrl;
        } catch (error) {
            console.error('Error generating QR code:', error);
            throw error;
        }
    }

    // Start QR code scanning
    async startScanning(videoElementId = 'scanner-video', onScan, onError) {
        if (this.isScanning) {
            return;
        }

        const video = document.getElementById(videoElementId);
        if (!video) {
            throw new Error('Scanner video element not found');
        }

        try {
            // Request camera access
            this.videoStream = await navigator.mediaDevices.getUserMedia({
                video: {
                    facingMode: 'environment', // Prefer back camera
                    width: { ideal: 1280 },
                    height: { ideal: 720 }
                }
            });

            video.srcObject = this.videoStream;
            await video.play();

            this.isScanning = true;

            // Create canvas for frame processing
            const canvas = document.createElement('canvas');
            const ctx = canvas.getContext('2d');

            // Scan for QR codes periodically
            this.scanInterval = setInterval(() => {
                if (!this.isScanning) return;

                canvas.width = video.videoWidth;
                canvas.height = video.videoHeight;

                ctx.drawImage(video, 0, 0);

                const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
                const code = jsQR(imageData.data, canvas.width, canvas.height, {
                    inversionAttempts: 'dontInvert'
                });

                if (code && code.data) {
                    // Parse the QR code data
                    const sessionId = this._parseQRData(code.data);
                    if (sessionId) {
                        this.stopScanning();
                        if (onScan) {
                            onScan(sessionId);
                        }
                    }
                }
            }, 100); // Scan every 100ms

        } catch (error) {
            console.error('Error starting QR scanner:', error);
            if (onError) {
                onError(error);
            }
            throw error;
        }
    }

    // Stop QR code scanning
    stopScanning() {
        this.isScanning = false;

        if (this.scanInterval) {
            clearInterval(this.scanInterval);
            this.scanInterval = null;
        }

        if (this.videoStream) {
            this.videoStream.getTracks().forEach(track => track.stop());
            this.videoStream = null;
        }

        const video = document.getElementById('scanner-video');
        if (video) {
            video.srcObject = null;
        }
    }

    // Parse QR code data to extract session ID
    _parseQRData(data) {
        try {
            // Check if it's a URL with our format
            if (data.includes('#join=')) {
                const match = data.match(/#join=([a-zA-Z0-9-]+)/);
                if (match) {
                    return match[1];
                }
            }

            // Check if it's just a session ID
            if (/^[a-zA-Z0-9-]+$/.test(data) && data.length >= 6) {
                return data;
            }

            return null;
        } catch (error) {
            console.error('Error parsing QR data:', error);
            return null;
        }
    }

    // Check if camera is available
    async isCameraAvailable() {
        try {
            const devices = await navigator.mediaDevices.enumerateDevices();
            return devices.some(device => device.kind === 'videoinput');
        } catch {
            return false;
        }
    }
}

// Global instance
window.QRHandler = QRHandler;
