const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const { spawn } = require('node:child_process');
const { once } = require('node:events');

test('the MySQL-configured server initializes catalogs without recreating managed routes and serves health checks on startup', async () => {
  const readyMarker = 'Startup health check passed';
  const child = spawn(process.execPath, ['-e', `
    const net = require('node:net');
    const db = require('./db.cjs');
    db.isMySqlConfigured = () => true;
    const models = require('./imageModelStore.cjs');
    const routes = require('./imageRouteStore.cjs');
    const initialized = [];
    models.ensureImageModelSchema = async () => initialized.push('models');
    routes.ensureImageRouteSchema = async () => initialized.push('routes');
    const createdModels = [];
    const createdRoutes = [];
    models.getImageModelById = async () => null;
    models.createManagedImageModel = async model => createdModels.push(model.id);
    routes.getImageRouteById = async () => null;
    routes.createManagedImageRoute = async route => createdRoutes.push(route.id);

    const listen = net.Server.prototype.listen;
    net.Server.prototype.listen = function (...args) {
      this.once('listening', async () => {
        try {
          const response = await fetch('http://127.0.0.1:' + this.address().port + '/api/health');
          const body = await response.json();
          if (initialized.includes('models') && initialized.includes('routes')
              && createdRoutes.length === 0
              && response.ok && body.status === 'ok') {
            console.log(${JSON.stringify(readyMarker)});
          } else {
            console.error('Unexpected startup health response', response.status, body);
            process.exitCode = 1;
          }
        } catch (error) {
          console.error(error);
          process.exitCode = 1;
        }
      });
      return listen.apply(this, args);
    };

    process.argv[1] = require.resolve('./server.cjs');
    require('node:module').runMain();
  `], {
    env: { ...process.env, PORT: '0', MYSQL_URL: '', MYSQL_HOST: '', MYSQL_USER: '', MYSQL_DATABASE: '' },
    timeout: 15000,
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', chunk => {
    stdout += chunk;
    if (stdout.includes(readyMarker)) child.kill();
  });
  child.stderr.on('data', chunk => { stderr += chunk; });
  await once(child, 'close');
  assert.ok(stdout.includes(readyMarker), stderr || stdout);
});

test('deployment bounds logs, includes telemetry modules, and mounts only read-only host metrics',()=>{
  const compose=fs.readFileSync('docker-compose.yml','utf8');
  assert.equal((compose.match(/max-size: "10m"/g)||[]).length,2);
  assert.equal((compose.match(/max-file: "3"/g)||[]).length,2);
  assert.ok(compose.includes('./storage/operations:/app/storage/operations:ro'));
  assert.doesNotMatch(compose,/docker.sock/);
  const dockerfile=fs.readFileSync('Dockerfile','utf8');
  assert.match(compose,/APP_COMMIT: \$\{APP_COMMIT:-\}/,'compose must forward the deployed commit into the image build');
  assert.match(dockerfile,/ARG APP_COMMIT=/);
  // Every local backend module server.cjs loads must be copied into the runtime image.
  const path=require('node:path');const seen=new Set();const queue=['server.cjs'];
  while(queue.length){const file=queue.pop();if(seen.has(file))continue;seen.add(file);
    for(const match of fs.readFileSync(file,'utf8').matchAll(/require\(\s*['"]\.\/([^'"]+)['"]\s*\)/g)){
      let target=match[1];if(!path.extname(target))target+=fs.existsSync(`${target}.cjs`)?'.cjs':'.js';
      if(fs.existsSync(target))queue.push(target);
    }}
  for(const name of [...seen].filter(file=>!file.includes('/')))assert.ok(dockerfile.includes(`COPY ${name} ./`),`${name} is required at runtime but missing from Dockerfile`);
  for(const name of ['operationsDashboard.cjs','operationsDashboardStore.cjs','operationsRuntimeMetrics.cjs','promptToolResponse.cjs'])assert.ok(dockerfile.includes(`COPY ${name} ./`));
  const collector=fs.readFileSync('scripts/collect-host-operations.py','utf8');
  assert.match(collector,/os.replace/);assert.match(collector,/timeout=3/);
});
