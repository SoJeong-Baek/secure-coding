// One-off script to populate the DB with demo sellers and sample product listings,
// using the real photos in seed-photos/, so the platform doesn't look empty during
// a walkthrough/demo.
// Usage: npm run seed
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcrypt');
const db = require('./database');
const { makeSolidPng } = require('../utils/placeholderImage');

const BCRYPT_ROUNDS = 12;
const SEED_PASSWORD = 'DemoPass123'; // shared login for every seed account, for convenience
const UPLOAD_DIR = path.join(__dirname, '..', 'public', 'uploads');
const PHOTOS_DIR = path.join(__dirname, '..', 'seed-photos');

const getUserByUsername = db.prepare('SELECT id FROM users WHERE username = ?');
// display_name is UNIQUE, so each seed account needs its own value even
// though nothing here asks for one — reuse the username, same as the
// legacy-account backfill in db/database.js does.
const insertUser = db.prepare('INSERT INTO users (username, display_name, password_hash, bio) VALUES (?, ?, ?, ?)');
const insertProduct = db.prepare(
  'INSERT INTO products (seller_id, name, price, description, image_path) VALUES (?, ?, ?, ?, ?)'
);

const SELLERS = [
  { username: 'minji_park', bio: '안 쓰는 물건 정리 중이에요.' },
  { username: 'dohyun_lee', bio: '이사 준비 중, 빠른 나눔 선호합니다.' },
  { username: 'sujin_choi', bio: '상태 좋은 물건만 올려요!' },
  { username: 'jiho_kim', bio: '직거래 환영합니다.' },
  { username: 'haeun_jung', bio: '문의는 채팅으로 주세요.' }
];

// `photo` is a filename inside seed-photos/. If it's missing, a solid-color
// placeholder is generated instead so seeding never hard-fails on a missing file.
const PRODUCTS = [
  { seller: 'minji_park', name: '아이폰 13 미니 (블루, 128GB)', price: 450000, description: '2년 사용, 생활기스 약간 있음. 배터리 상태 88%.', photo: '아이폰.png', color: [79, 110, 189] },
  { seller: 'minji_park', name: '에어팟 프로3', price: 300000, description: '두 번 사용, 박스/충전케이블 포함.', photo: '에어팟.png', color: [230, 230, 230] },
  { seller: 'dohyun_lee', name: '접이식 미니 자전거', price: 85000, description: '통학용으로 6개월 탔습니다. 타이어 최근 교체.', photo: '접이식자전거.png', color: [214, 87, 61] },
  { seller: 'dohyun_lee', name: '경영학 전공서적 세트 (5권)', price: 120000, description: '필기 거의 없음. 한 번에 가져가시면 더 할인 가능.', photo: '경영학서적.png', color: [196, 164, 108] },
  { seller: 'sujin_choi', name: '원목 책상 (1200x600)', price: 70000, description: '자취방에서 쓰던 책상, 흠집 약간 있어요. 직접 수령 필요.', photo: '원목책상.png', color: [169, 122, 79] },
  { seller: 'sujin_choi', name: '스탠드형 행거', price: 15000, description: '조립식, 사용감 적음.', photo: '행거.png', color: [120, 120, 120] },
  { seller: 'jiho_kim', name: '소형 미니 냉장고', price: 90000, description: '원룸용 소형 냉장고, 작동 잘 됩니다.', photo: '냉장고.png', color: [225, 225, 235] },
  { seller: 'jiho_kim', name: '게이밍 마우스', price: 25000, description: '무선 게이밍 마우스, 배터리 포함.', photo: '마우스.png', color: [40, 40, 45] },
  { seller: 'haeun_jung', name: '캠핑 의자 2개 세트', price: 18000, description: '한 번 사용, 수납가방 포함.', photo: '의자.png', color: [92, 148, 97] },
  { seller: 'haeun_jung', name: 'DSLR 카메라 (캐논)', price: 250000, description: '기본 렌즈 포함, 셔터 카운트 낮음.', photo: '카메라.png', color: [45, 45, 45] }
];

function ensureUploadDir() {
  if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

// Never trust/reuse the source filename for the served path — copy the bytes
// under a freshly generated name, same convention as a real user upload.
function importPhoto(sourceFilename) {
  ensureUploadDir();
  const sourcePath = path.join(PHOTOS_DIR, sourceFilename);
  const ext = path.extname(sourceFilename) || '.png';
  const filename = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}${ext}`;
  fs.copyFileSync(sourcePath, path.join(UPLOAD_DIR, filename));
  return `/uploads/${filename}`;
}

function writePlaceholderImage(color) {
  ensureUploadDir();
  const filename = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}.png`;
  fs.writeFileSync(path.join(UPLOAD_DIR, filename), makeSolidPng(640, 480, color));
  return `/uploads/${filename}`;
}

function resolveImage(product) {
  if (product.photo && fs.existsSync(path.join(PHOTOS_DIR, product.photo))) {
    return importPhoto(product.photo);
  }
  console.log(`  (seed-photos/${product.photo} 없음 — 단색 이미지로 대체)`);
  return writePlaceholderImage(product.color);
}

async function main() {
  const already = getUserByUsername.get(SELLERS[0].username);
  if (already) {
    console.log('이미 시드 데이터가 존재하는 것 같습니다 (예: minji_park 계정 발견). 중복 생성을 막기 위해 종료합니다.');
    return;
  }

  const sellerIds = {};
  for (const seller of SELLERS) {
    const hash = await bcrypt.hash(SEED_PASSWORD, BCRYPT_ROUNDS);
    const info = insertUser.run(seller.username, seller.username, hash, seller.bio);
    sellerIds[seller.username] = info.lastInsertRowid;
    console.log(`계정 생성: ${seller.username}`);
  }

  for (const product of PRODUCTS) {
    const imagePath = resolveImage(product);
    insertProduct.run(sellerIds[product.seller], product.name, product.price, product.description, imagePath);
    console.log(`상품 등록: ${product.name} (${product.seller}) — ${imagePath}`);
  }

  console.log(`\n완료! 판매자 ${SELLERS.length}명, 상품 ${PRODUCTS.length}개가 등록되었습니다.`);
  console.log(`모든 시드 계정의 비밀번호: ${SEED_PASSWORD}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
