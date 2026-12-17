module.exports = {
  apps: [{
    name: 'noir-checker',
    script: 'server.js',
    cwd: __dirname,
    env: { NODE_ENV: 'production', PORT: 8080 },
    max_memory_restart: '500M',
    restart_delay: 2000,
    autorestart: true,
  }]
};
