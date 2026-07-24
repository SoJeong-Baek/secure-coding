const zlib = require('zlib');

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(Buffer.concat([typeBuf, data])) >>> 0, 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

// Builds a minimal, dependency-free solid-color PNG (8-bit truecolor) with a
// slightly darker border so thumbnails are visually distinguishable in a grid,
// entirely by hand-assembling the PNG chunks — no image library required.
function makeSolidPng(width, height, [r, g, b]) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width, 0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData[8] = 8; // bit depth
  ihdrData[9] = 2; // color type: truecolor (RGB)
  ihdrData[10] = 0; // compression method
  ihdrData[11] = 0; // filter method
  ihdrData[12] = 0; // interlace method
  const ihdr = chunk('IHDR', ihdrData);

  const rowBytes = width * 3;
  const raw = Buffer.alloc((rowBytes + 1) * height);
  const border = 10;
  const [br, bg, bb] = [Math.max(r - 40, 0), Math.max(g - 40, 0), Math.max(b - 40, 0)];

  for (let y = 0; y < height; y++) {
    const rowStart = y * (rowBytes + 1);
    raw[rowStart] = 0; // filter: none
    const onBorderRow = y < border || y >= height - border;
    for (let x = 0; x < width; x++) {
      const onBorderCol = x < border || x >= width - border;
      const useBorder = onBorderRow || onBorderCol;
      const px = rowStart + 1 + x * 3;
      raw[px] = useBorder ? br : r;
      raw[px + 1] = useBorder ? bg : g;
      raw[px + 2] = useBorder ? bb : b;
    }
  }

  const idat = chunk('IDAT', zlib.deflateSync(raw));
  const iend = chunk('IEND', Buffer.alloc(0));
  return Buffer.concat([signature, ihdr, idat, iend]);
}

module.exports = { makeSolidPng };
