const config = require('./config');
const { server } = require('./app');

server.listen(config.port, () => {
  console.log(`천둥장터 서버 실행 중 — http://localhost:${config.port}`);
});
