/**
 * CI-specific global teardown for Playwright tests
 * Stops the local server
 */

module.exports = async (config) => {
  console.log('🛑 Running CI teardown for SyncAudio tests');
  
  if (config && config.globalSetupResult && config.globalSetupResult.serverProcess) {
    const serverProcess = config.globalSetupResult.serverProcess;
    console.log('Stopping local server...');
    serverProcess.kill();
    
    await new Promise((resolve) => {
      serverProcess.on('exit', () => {
        console.log('✅ Local server stopped');
        resolve();
      });
      
      setTimeout(() => {
        serverProcess.kill('SIGKILL');
        resolve();
      }, 5000);
    });
  }
  
  return config;
};
