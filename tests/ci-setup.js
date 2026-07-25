/**
 * CI-specific global setup for Playwright tests
 * Starts a local server for testing the example page
 */

const http = require('http');
const { spawn } = require('child_process');

module.exports = async (config) => {
  console.log('🚀 Running CI setup for SyncAudio tests');
  
  let serverProcess = null;
  
  return new Promise((resolve, reject) => {
    serverProcess = spawn('node', ['server.js'], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        PORT: '8080'
      }
    });
    
    const checkServer = () => {
      http.get('http://localhost:8080', (res) => {
        if (res.statusCode === 200) {
          console.log('✅ Local server started on port 8080');
          resolve({ ...config, globalSetupResult: { serverProcess } });
        } else {
          setTimeout(checkServer, 500);
        }
      }).on('error', () => {
        setTimeout(checkServer, 500);
      });
    };
    
    setTimeout(checkServer, 1000);
    
    setTimeout(() => {
      if (serverProcess) serverProcess.kill();
      reject(new Error('Server failed to start within 30 seconds'));
    }, 30000);
  });
};
