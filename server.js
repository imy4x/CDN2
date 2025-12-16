const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const path = require('path');
const { v4: uuidv4 } = require('uuid');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

// Serve static files from public directory
app.use(express.static(path.join(__dirname, 'public')));

// Session management - stores active sharing sessions
const sessions = new Map();

// WebSocket connection handling
wss.on('connection', (ws) => {
    console.log('New WebSocket connection');
    
    ws.isAlive = true;
    ws.sessionId = null;
    ws.role = null; // 'sender' or 'receiver'
    
    ws.on('pong', () => {
        ws.isAlive = true;
    });
    
    ws.on('message', (data) => {
        try {
            const message = JSON.parse(data);
            handleMessage(ws, message);
        } catch (error) {
            console.error('Error parsing message:', error);
            sendError(ws, 'Invalid message format');
        }
    });
    
    ws.on('close', () => {
        console.log('WebSocket connection closed');
        handleDisconnect(ws);
    });
    
    ws.on('error', (error) => {
        console.error('WebSocket error:', error);
    });
});

// Handle incoming messages
function handleMessage(ws, message) {
    const { type, sessionId, payload } = message;
    
    switch (type) {
        case 'create-session':
            handleCreateSession(ws, payload);
            break;
            
        case 'join-session':
            handleJoinSession(ws, sessionId, payload);
            break;
            
        case 'offer':
        case 'answer':
        case 'ice-candidate':
            relayToPeer(ws, message);
            break;
            
        case 'file-info':
        case 'resume-request':
        case 'resume-response':
            relayToPeer(ws, message);
            break;
            
        default:
            console.log('Unknown message type:', type);
    }
}

// Create a new sharing session
function handleCreateSession(ws, payload) {
    const sessionId = uuidv4().substring(0, 8); // Short session ID
    
    sessions.set(sessionId, {
        sender: ws,
        receiver: null,
        fileInfo: payload?.fileInfo || null,
        createdAt: Date.now()
    });
    
    ws.sessionId = sessionId;
    ws.role = 'sender';
    
    send(ws, {
        type: 'session-created',
        sessionId: sessionId
    });
    
    console.log(`Session created: ${sessionId}`);
}

// Join an existing session
function handleJoinSession(ws, sessionId, payload) {
    const session = sessions.get(sessionId);
    
    if (!session) {
        sendError(ws, 'Session not found');
        return;
    }
    
    if (session.receiver) {
        sendError(ws, 'Session already has a receiver');
        return;
    }
    
    session.receiver = ws;
    ws.sessionId = sessionId;
    ws.role = 'receiver';
    
    // Notify both parties
    send(ws, {
        type: 'session-joined',
        sessionId: sessionId,
        fileInfo: session.fileInfo
    });
    
    send(session.sender, {
        type: 'peer-joined',
        sessionId: sessionId
    });
    
    console.log(`Receiver joined session: ${sessionId}`);
}

// Relay message to the peer in the same session
function relayToPeer(ws, message) {
    const session = sessions.get(ws.sessionId);
    
    if (!session) {
        sendError(ws, 'Not in a session');
        return;
    }
    
    const peer = ws.role === 'sender' ? session.receiver : session.sender;
    
    if (peer && peer.readyState === WebSocket.OPEN) {
        send(peer, message);
    }
}

// Handle disconnection
function handleDisconnect(ws) {
    if (!ws.sessionId) return;
    
    const session = sessions.get(ws.sessionId);
    if (!session) return;
    
    // Notify peer about disconnection
    const peer = ws.role === 'sender' ? session.receiver : session.sender;
    if (peer && peer.readyState === WebSocket.OPEN) {
        send(peer, {
            type: 'peer-disconnected',
            role: ws.role
        });
    }
    
    // Clean up session if sender disconnects
    if (ws.role === 'sender') {
        sessions.delete(ws.sessionId);
        console.log(`Session deleted: ${ws.sessionId}`);
    } else {
        session.receiver = null;
    }
}

// Helper functions
function send(ws, data) {
    if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(data));
    }
}

function sendError(ws, message) {
    send(ws, { type: 'error', message });
}

// Heartbeat to detect dead connections
const heartbeatInterval = setInterval(() => {
    wss.clients.forEach((ws) => {
        if (!ws.isAlive) {
            return ws.terminate();
        }
        ws.isAlive = false;
        ws.ping();
    });
}, 30000);

// Clean up old sessions (older than 1 hour)
const cleanupInterval = setInterval(() => {
    const now = Date.now();
    const maxAge = 60 * 60 * 1000; // 1 hour
    
    sessions.forEach((session, sessionId) => {
        if (now - session.createdAt > maxAge) {
            sessions.delete(sessionId);
            console.log(`Session expired: ${sessionId}`);
        }
    });
}, 5 * 60 * 1000); // Check every 5 minutes

// Graceful shutdown
process.on('SIGTERM', () => {
    clearInterval(heartbeatInterval);
    clearInterval(cleanupInterval);
    wss.close();
    server.close();
});

// Start server
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
    console.log(`🚀 Human CDN Server running on port ${PORT}`);
    console.log(`📁 Serving static files from /public`);
});
