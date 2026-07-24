# 천둥장터 (Tiny Second-hand Shopping Platform)

작은 규모의 중고거래 웹 플랫폼입니다. 회원가입/로그인, 상품 등록·조회·검색·관리, 전체/1:1 채팅,
토스페이먼츠 연동 상품 결제, 신고 기반 자동 제재(상품 차단·계정 휴면 전환)와 관리자 콘솔
(신고/회원/거래/상품 휴지통/활동 로그)을 제공합니다. 이 문서는 프로젝트 개발 전 과정(요구사항
분석 → 시스템 설계 → 구현 → 체크리스트/테스팅 → 유지보수)을 정리한 보고서입니다.

- 개발일: 2026-07-22
- 스택: Node.js (Express) + EJS + better-sqlite3 + Socket.IO

---

## 목차

1. [요구사항 분석](#1-요구사항-분석)
2. [시스템 설계](#2-시스템-설계)
3. [구현](#3-구현)
4. [체크리스트 및 테스팅](#4-체크리스트-및-테스팅)
5. [실행 방법](#5-실행-방법)
6. [유지보수](#6-유지보수)

---

## 1. 요구사항 분석

요구사항은 제공된 스펙 이미지를 기준으로 4개의 상위 기능(회원, 상품, 채팅, 신고/제재)으로
분류했습니다. 각 항목을 실제 라우트/DB 컬럼으로 매핑하여 누락 없이 구현했는지 추적했습니다.

### 1.1 회원 (Auth)

| 원문 요구사항 | 구현 매핑 |
|---|---|
| 로그인 페이지가 있어야 함 | `GET/POST /login` |
| 회원가입 페이지가 필요함 | `GET/POST /register` |
| 사용자 프로필을 확인할 수 있음 | `GET /users/:id` |
| 마이페이지 기능 (소개글 및 비밀번호 업데이트) | `GET/POST /mypage` |
| 아이디는 중복되지 않아야 함 | `users.username UNIQUE` 제약 + 가입 시 사전 조회 |
| 유저 정보는 데이터베이스로 관리 | `users` 테이블 (SQLite) |

### 1.2 상품 (Products)

| 원문 요구사항 | 구현 매핑 |
|---|---|
| 상품 등록 페이지 | `GET/POST /products/new`, `POST /products` |
| 내가 등록한 상품 확인/관리 | `GET /products/mine`, 수정 `GET/POST /products/:id/edit`, 삭제 `POST /products/:id/delete` |
| 상품명, 가격, 사진 표시 | 상품 상세 페이지(`/products/:id`)에 3항목 모두 표시 |
| 누구나 조회 가능 | 로그인 사용자라면 소유자가 아니어도 조회 가능 (비로그인은 로그인 페이지로 유도) |
| 상품 정보는 데이터베이스로 관리 | `products` 테이블 |
| 목록에서는 이름만, 클릭 시 상세 페이지 | 홈(`/`)은 이름만 노출하는 목록, 클릭 시 `/products/:id`에서 상세 정보 표시 |

### 1.3 소통 (Chat)

| 원문 요구사항 | 구현 매핑 |
|---|---|
| 사용자 간 채팅 가능 | Socket.IO 기반 실시간 채팅 |
| 전체 유저가 소통하는 채팅 | `GET /chat` (room = `global`) |
| 1:1 채팅 | `GET /chat/dm/:userId` (room = `dm:<idA>-<idB>`) |

### 1.4 신고/제재 (Moderation)

| 원문 요구사항 | 구현 매핑 |
|---|---|
| 불량 상품/사용자 신고 | `POST /products/:id/report`, `POST /users/:id/report` |
| 신고 사유 작성 필수 | `reason` 필드 필수, 1~500자 검증 |
| 일정 횟수 이상 신고된 상품은 차단 | `products.report_count >= REPORT_THRESHOLD_PRODUCT(기본 5)` 시 `status='blocked'` |
| 일정 횟수 이상 신고된 유저는 휴면 전환 | `users.report_count >= REPORT_THRESHOLD_USER(기본 5)` 시 `status='dormant'`, 이후 로그인 차단 |

### 1.5 스펙에 없어 별도로 판단한 사항 (설계 결정)

요구사항 이미지에 명시되지 않았지만, 실제 서비스로서 최소한의 안전장치가 필요하다고 판단해
아래 사항을 추가로 결정했습니다.

- **자기 자신/자신의 상품은 신고할 수 없음** — 그렇지 않으면 신고 수를 스스로 조작할 수 있음.
- **동일 대상에 대한 중복 신고 방지** (`reports` 테이블 `UNIQUE(reporter_id, target_type, target_id)`) — 1명이 반복 신고로 임계치를 혼자 채우는 것을 방지.

### 1.6 두 번째 요구사항 라운드 (송금·검색·관리자 전체 관리)

개발 완료 후 추가로 다음 요구사항을 전달받아 반영했습니다.

| 원문 요구사항 | 구현 매핑 |
|---|---|
| 유저들 간의 송금이 가능해야함 | 실제로는 "구매자 → 플랫폼 결제 → 판매자 내부 잔액 적립" 구조로 구현 (토스페이먼츠 연동). 상세 배경은 1.7 참고 |
| 상품을 검색할 수 있어야 함 | 홈(`/?q=검색어`)에서 상품명 부분 일치 검색 |
| 관리자가 플랫폼의 모든 요소를 관리할 수 있어야 함 | 관리자 콘솔에 **거래 내역**(`/admin/payments`) 탭 추가 — 신고 관리·회원 관리·상품 휴지통·활동 로그와 합쳐 5개 탭으로 플랫폼의 회원/상품/거래/신고/관리자 행위를 모두 관리자가 조회·제어할 수 있음 |

### 1.7 "유저 간 송금"을 실제로 어떻게 구현했는가

"송금"이라는 표현과 실제로 구현 가능한 것 사이에 차이가 있어 사용자와 논의 후 방향을 정했습니다.

- 토스페이먼츠 같은 PG(결제대행사)는 "구매자가 가맹점에 결제"하는 구조이지, 개인 계좌 간
  실시간 송금이 아닙니다. 진짜 계좌 간 송금·정산은 별도의 전자금융업 등록/제휴가 필요해
  "Tiny" 프로젝트 범위를 벗어납니다.
- 그래서 **"상품 구매 결제" 흐름**으로 구현했습니다: 구매자가 상품 상세 페이지에서
  "구매하기"를 누르면 토스페이먼츠 결제창으로 이동해 실제 결제를 진행하고, 결제가
  서버에서 확인(confirm)되면 그 금액만큼 **판매자의 플랫폼 내부 잔액(`users.balance`)**
  이 적립됩니다. 판매자가 이 잔액을 실제 은행 계좌로 출금하는 기능은 없습니다(별도 정산
  라이선스가 필요한 영역이라 6.2에 알려진 제한사항으로 남겨둠).
- 결제 연동사는 사용자가 **토스페이먼츠**를 선택했습니다. 테스트 API 키는 무료 회원가입
  후 발급받아야 해서 코드에 포함하지 않았고, `.env`의 `TOSS_CLIENT_KEY`/`TOSS_SECRET_KEY`로
  주입하도록 설계했습니다 (5장 실행 방법 참고). 키가 없으면 "구매하기"는 에러 없이
  "결제 기능 준비 중" 안내만 표시합니다.

**왜 프론트엔드 단독으로 결제 API를 호출하지 않는가** — 주문 정보(특히 금액)를 프론트엔드가
들고 있다가 그대로 결제 API에 넘기는 구조라면, 사용자가 결제 직전에 브라우저에서 값을
조작해 다른 금액으로 결제를 시도할 수 있습니다. PG사 쪽에서 어느 정도 방어하더라도, 서비스가
"주문이 실제로 어떤 금액으로 요청됐는지" 자체를 프론트엔드 값에만 의존해 기록한다면 데이터
위변조 위험과, 주문이 성공/실패/취소 중 어느 지점에서 끝났는지 추적하기 어려운 문제가
남습니다. 그래서 이 프로젝트는 처음부터 서버가 주문의 출처(source of truth)가 되도록
설계했습니다:

1. `POST /products/:id/buy` — "구매하기"를 눌러도 결제 금액은 그 순간 `products.price`를
   서버가 DB에서 다시 읽어 사용합니다. 클라이언트가 보낸 값은 금액 결정에 전혀 쓰이지 않습니다.
2. 같은 요청에서 `payments` 테이블에 `pending` 상태로 주문을 먼저 기록합니다 — 누가, 얼마에,
   어떤 상품을, 언제 주문했는지가 결제 성공 여부와 무관하게 서버 DB에 남아 추적 가능합니다.
3. 결제 완료 후 Toss가 브라우저를 `/payments/success`로 되돌려보내도, 이 리다이렉트 자체는
   결제 증거로 취급하지 않습니다. 서버가 시크릿 키로 Toss confirm API(`POST
   /v1/payments/confirm`)를 **서버-서버로** 직접 호출해 승인이 성공해야만 상태를 `paid`로
   바꿉니다 (`utils/toss.js`).
4. confirm을 호출하기 전, 콜백으로 돌아온 `orderId`의 `buyer_id`가 지금 로그인한 사용자와
   같은지, 콜백의 `amount`가 1단계에서 서버가 저장해둔 금액과 같은지부터 검사합니다. 하나라도
   다르면 Toss confirm 호출조차 하지 않고 바로 거부합니다.
5. 승인 처리와 판매자 잔액 적립은 `db.transaction`으로 하나의 원자적 단위로 묶여 있어
   중간에 실패해도 절반만 반영되는 일이 없습니다 (`applyPaidOutcome`). 상품을 "판매완료"로
   표시하고 게시글을 지울지는 이 트랜잭션에 포함되지 않고, 결제 확정 후 판매자가 알림을 보고
   직접 확인하는 별도 단계입니다 — 3.6 이후에 정리된 이유는 3.7 참고.

즉 사용자가 결제창 직전에 금액을 조작해 API를 호출해도 서버는 자신이 1단계에서 저장해 둔
금액만 신뢰하므로 영향이 없고, 모든 주문은 성공 여부와 관계없이 `payments` 테이블에
`pending`/`paid`/`failed` 상태로 남아 추적할 수 있습니다. (각 방어 지점의 코드 위치는
[3.3 보안 구현 상세](#33-보안-구현-상세) 표의 "결제 금액 클라이언트 신뢰 안 함" 이하 행 참고)

---

## 2. 시스템 설계

### 2.1 아키텍처

```
[Browser] --HTTP(S)--> [Express App] --prepared statements--> [SQLite (better-sqlite3)]
    |                        |
    |--WebSocket(Socket.IO)--|  (세션 쿠키를 공유하여 인증)
```

- 단일 Node.js 프로세스에서 HTTP 서버(Express)와 WebSocket 서버(Socket.IO)를 같은
  `http.Server` 인스턴스 위에서 실행 (`app.js`).
- 세션은 `express-session` + 자체 구현한 SQLite 세션 스토어(`db/sessionStore.js`)를 사용해
  서버 재시작에도 로그인 상태가 유지되도록 함.
- Socket.IO는 Express와 동일한 세션 미들웨어를 재사용하여, 쿠키 기반으로 소켓 연결을 인증함
  (`sockets/chat.js`의 `io.use(wrapExpressMiddleware(sessionMiddleware))`).

### 2.2 기술 스택 선정 이유

| 영역 | 선택 | 이유 |
|---|---|---|
| 서버 프레임워크 | Express | 소규모 프로젝트에 적합한 최소 구성, 미들웨어 체인으로 인증/CSRF/검증 계층 분리가 쉬움 |
| DB | better-sqlite3 | 별도 DB 서버 설치 없이 파일 하나로 동작(=배포/실행이 간단), 동기 API라 트랜잭션 처리(신고 임계치 체크)가 단순해짐 |
| 템플릿 | EJS | 서버 렌더링 + 기본 HTML 이스케이프로 XSS 방지, 별도 프론트엔드 빌드 체인 불필요 |
| 실시간 채팅 | Socket.IO | 재연결/폴백 처리가 내장되어 있어 순수 WebSocket보다 안정적 |
| 인증 | bcrypt + express-session | 업계 표준 해시 알고리즘 + 검증된 세션 라이브러리 |

`connect-sqlite3`(세션 스토어)와 `multer@1.x`는 각각 `npm audit`에서 취약점이 있는
전이 의존성(`sqlite3`→`node-gyp`→`tar`)을 끌어와 제외/업그레이드했습니다
([4.3 의존성 보안](#43-의존성-보안-npm-audit) 참고).

### 2.3 데이터베이스 설계 (ERD 요약)

```
users               products              messages              reports
--------            --------              --------              --------
id (PK)             id (PK)               id (PK)               id (PK)
username UNIQUE     seller_id (FK users)  room                  reporter_id (FK users)
display_name (공개 표시 이름, 3.11 참고)
password_hash       name                  sender_id (FK users)  target_type (user|product)
bio                 price                 content               target_id
status              description           product_id (FK products, nullable) reason
role (user|admin)   image_path            created_at            created_at
report_count        status                                      UNIQUE(reporter_id, target_type, target_id)
suspended_until     report_count
suspended_reason    deleted_at (soft delete)
balance             sold_at (soft-sold marker)
default_recipient_name (기본 배송지)
default_address, default_address_detail
default_phone
created_at          created_at

admin_actions                payments                      favorites            notifications
--------                     --------                      --------             --------
id (PK)                      id (PK)                        id (PK)              id (PK)
admin_id (FK users)          order_id UNIQUE (토스 orderId)  user_id (FK users)   user_id (FK users)
action                       buyer_id (FK users)             product_id (FK products) type
target_type (user|product)   seller_id (FK users)            created_at           message
target_id                    product_id (FK products, nullable) UNIQUE(user_id, product_id) link
detail                       product_name (스냅샷)                                is_read
created_at                   amount                                               created_at
                              status (pending|paid|failed|cancelled)
                              toss_payment_key
                              recipient_name (배송지 스냅샷)
                              shipping_address, shipping_address_detail
                              phone, buyer_message
                              created_at, updated_at
```

```
chat_reads (DM 읽음 마커, 3.10 참고)
--------
user_id (FK users)
room
last_read_message_id
PRIMARY KEY (user_id, room)
```

`messages.product_id`는 1:1 채팅에서 "이 메시지가 어떤 상품 문의인지"를 나타내는 선택
필드입니다 (전체 채팅에는 항상 NULL). `users.role`/`suspended_until`/`suspended_reason`과
`products.deleted_at`, `admin_actions` 테이블 전체는 관리자 기능용입니다.
`products.deleted_at`은 하드 삭제가 아니라 소프트 삭제(휴지통) 표시이고, `admin_actions`는
어떤 관리자가 언제 무엇을 했는지 남기는 감사 로그입니다. `users.balance`는 판매 대금이
쌓이는 플랫폼 내부 잔액(원 단위 정수)이고, `products.sold_at`은 "판매완료" 소프트 표시입니다
— 결제가 확정된다고 자동으로 채워지지는 않고, 판매자가 알림을 보고 직접 확인해야 채워집니다
(3.7 참고). `payments`는 결제 시도 1건당 1행으로, `amount`는 항상
결제 시점의 `products.price`에서 서버가 직접 읽어온 값이며 클라이언트가 보낸 값을
쓰지 않습니다. `payments.recipient_name`/`shipping_address`/`phone`/`buyer_message`는
주문 시점에 입력한 배송 정보의 스냅샷이고, `users.default_*`는 회원이 저장해둔 최신
기본 배송지입니다 — 왜 두 곳으로 나눴는지는 3.8 참고. `favorites`는 찜(위시리스트) 관계
테이블로 `UNIQUE(user_id, product_id)`가 중복 찜을 막습니다. `notifications`는 인앱 알림의
저장소로, 실시간 푸시(Socket.IO)는 그 위에 얹은 best-effort 기능이라 오프라인이었던
사용자도 다음 로그인 때 이 테이블에서 알림을 다시 볼 수 있습니다. 자세한 배경은 1.7, 3.5 참고.

전체 DDL은 [`db/schema.sql`](db/schema.sql)에 있습니다. 외래키(`FOREIGN KEY ... ON DELETE CASCADE`)를
활성화(`PRAGMA foreign_keys = ON`)하여 사용자 삭제 시 관련 상품/메시지가 고아 레코드로 남지 않도록 했습니다.

### 2.4 라우트 설계

| 메서드/경로 | 인증 | 설명 |
|---|---|---|
| GET/POST `/register` | 비로그인만 | 회원가입 |
| GET/POST `/login` | 비로그인만 | 로그인 |
| POST `/logout` | 로그인 | 로그아웃 |
| GET `/mypage` | 로그인 | 마이페이지 조회 |
| POST `/mypage` | 로그인 | 프로필 정보(표시 이름/소개글/기본 배송지) 수정 — 비밀번호와는 별개 폼/라우트 (3.11 후속 참고) |
| POST `/mypage/password` | 로그인 | 비밀번호 변경 전용, 현재 비밀번호 재확인 필요 |
| GET `/users/:id` | 로그인 | 프로필 조회, 사용자 신고 |
| POST `/users/:id/report` | 로그인 | 사용자 신고 |
| GET `/` | 로그인 | 상품 목록(이름만) + `?q=` 검색 |
| GET/POST `/products/new`, `/products` | 로그인 | 상품 등록 |
| GET `/products/mine` | 로그인 | 내 상품 관리 |
| GET/POST `/products/:id/edit`, `/products/:id` | 로그인+소유자 | 상품 수정 |
| POST `/products/:id/delete` | 로그인+소유자 | 상품 삭제 |
| GET `/products/:id` | 로그인 | 상품 상세(이름/가격/사진) |
| POST `/products/:id/report` | 로그인 | 상품 신고 |
| POST `/products/:id/confirm-sale` | 로그인+소유자 | 결제 완료된 주문을 판매완료 처리(게시글도 함께 삭제) |
| POST `/products/:id/decline-sale` | 로그인+소유자 | 결제 완료된 주문을 취소("나중에") — 적립금 회수 후 다시 판매중 상태로 되돌림 (3.9 참고) |
| GET `/chat` | 로그인 | 전체 채팅방 |
| GET `/chat/dm/:userId` | 로그인 | 1:1 채팅방 |
| GET `/products/:id/buy` | 로그인 | 배송 정보 입력 폼 (저장된 기본 배송지가 있으면 자동 채움) |
| POST `/products/:id/buy` | 로그인 | 배송 정보 검증 → pending 주문 생성(배송 정보 스냅샷 포함) + 토스 결제창으로 연결 |
| GET `/payments/success` | 로그인 | 토스 결제 성공 리다이렉트 — 서버가 결제 승인(confirm) 후 판매자 잔액 적립 |
| GET `/payments/fail` | 로그인 | 토스 결제 실패/취소 리다이렉트 |
| GET `/payments/history` | 로그인 | 내 거래 내역(구매+판매) 조회 |
| POST `/products/:id/favorite`, `/products/:id/unfavorite` | 로그인 | 찜 추가/해제 (본인 상품은 찜 불가) |
| GET `/favorites` | 로그인 | 내 찜 목록 |
| GET `/notifications` | 로그인 | 내 알림 목록 조회 (조회 시 전체 읽음 처리) |
| GET `/admin/reports` | 관리자 | 신고 내역 조회 및 처리 |
| GET `/admin/users` | 관리자 | 전체 회원 목록 — 신고 여부와 무관하게 정지/해제 가능 |
| GET `/admin/trash` | 관리자 | 소프트 삭제된 상품(휴지통) 조회, 복구/영구삭제 |
| GET `/admin/payments` | 관리자 | 플랫폼 전체 거래 내역 조회 |
| GET `/admin/logs` | 관리자 | 관리자 활동 감사 로그 조회 |
| POST `/admin/users/:id/suspend` | 관리자 | 사용자 정지 (3일/7일/30일/180일/영구, 영구는 관리자 비밀번호 재확인 필요) |
| POST `/admin/users/:id/reinstate` | 관리자 | 휴면/정지 해제 |
| POST `/admin/products/:id/delete` | 관리자 | 소유자와 무관하게 상품을 휴지통으로 이동(소프트 삭제) |
| POST `/admin/products/:id/restore` | 관리자 | 휴지통에서 상품 복구 |
| POST `/admin/products/:id/purge` | 관리자 | 휴지통 상품 영구 삭제 (관리자 비밀번호 재확인 필요) |

### 2.5 보안 설계 결정

시작 디렉터리명(`secure-coding`)에 맞춰, 요구사항 구현과 별개로 아래 보안 원칙을 설계
단계부터 반영했습니다. 세부 구현은 [3.3](#33-보안-구현-상세)에 정리했습니다.

- 인증정보는 절대 평문 저장하지 않음 (bcrypt, cost factor 12)
- 모든 DB 접근은 prepared statement로 처리 (SQL Injection 방지)
- 상태 변경 요청(POST)에는 CSRF 토큰 검증
- 파일 업로드는 화이트리스트 MIME 검사 + 서버 생성 파일명 (경로 조작/실행파일 업로드 방지)
- 인가(authorization)는 세션의 소유자 ID와 리소스의 `seller_id`를 서버에서 직접 비교 (클라이언트 입력 신뢰 안 함)

**왜 URL이 `/products/32`처럼 단순한가 (IDOR 방어에 대한 설명)** — 순차 증가하는 정수 ID를
URL에 그대로 노출하면 "IDOR(Insecure Direct Object Reference)"라는 취약점을 떠올리기 쉽습니다:
`/products/32`를 `/products/33`으로 바꿔서 접근했을 때 서버가 권한을 확인하지 않으면 남의
데이터를 볼 수 있는 문제입니다. 하지만 이 취약점의 원인은 "ID가 예측 가능하다"는 것 자체가
아니라 **서버가 매 요청마다 소유권/권한을 검증하지 않는 것**입니다. ID를 UUID처럼 안 보이게
바꾸는 건 추측을 어렵게 할 뿐(security through obscurity) 근본적인 방어가 아닙니다. 이 프로젝트는
반대로 접근해서, ID는 단순하게 두고 **모든 상태 변경/민감 조회 라우트가 서버에서 소유자·참여자·
역할을 직접 검증**하도록 했습니다:

- 상품 수정/삭제: `product.seller_id === req.user.id` 확인 (`routes/products.js`)
- 결제 조회: `payment.buyer_id === req.user.id` 확인, `orderId`도 추측 불가능한 랜덤 토큰
  (`routes/payments.js`)
- 1:1 채팅방: 방 이름(`dm:<내ID>-<상대ID>`) 자체가 로그인 세션의 내 ID로부터 서버가 유도하므로,
  URL의 `:userId`를 바꿔도 남이 아닌 "나와 그 상대"의 방만 열림 (`routes/chat.js`)
- 관리자 전용 라우트: `requireAdmin` 미들웨어로 역할 확인 (`middleware/auth.js`)

또한 세션 식별자(`connect.sid`)와 CSRF 토큰처럼 실제로 민감한 값은 애초에 URL이 아니라
`httpOnly` 쿠키와 폼 hidden 필드에만 담아서, 브라우저 히스토리·서버 로그·`Referer` 헤더로
새어나가지 않게 했습니다. (전체 라우트별 인가 구현은 [3.3](#33-보안-구현-상세) 표 참고)

**그런데 사용자 프로필/채팅 URL(`/users/:id`, `/chat/dm/:id`)만은 예외적으로 불투명(opaque)
ID로 바꿨습니다** — 위 원칙("ID를 숨기는 건 근본 방어가 아니다")과 모순돼 보일 수 있어 짚어둡니다.
이 둘은 애초부터 IDOR 문제가 아니었습니다: 로그인한 사용자라면 누구의 프로필이든 보는 게
의도된 동작이고(공개 마켓플레이스니까요), 서버 인가도 이미 정확했습니다. 대신 지적받은 건
**다른 종류의 문제**입니다 — 숫자가 순차 증가한다는 것 자체가, `/users/1`부터 `/users/N`까지
그냥 반복 요청하면 로그인한 전체 회원 명단(아이디, 프로필)을 긁어갈 수 있게 만든다는 점입니다.
이건 "권한 없이 남의 데이터를 본다"가 아니라 "의도된 공개 데이터라도 무차별로 훑어가는 걸
성가시게 만든다"는, 목적이 다른 방어(정보 스크래핑/열거 완화)입니다. 그래서:

- `users.public_id`(64비트 무작위 16진수, `utils/publicId.js`)를 신설해 `/users/:id`,
  `/chat/dm/:id`가 이 값만 받도록 변경 (`routes/users.js`, `routes/chat.js`). DB 내부적으로는
  여전히 순차 정수 `id`가 진짜 PK/FK로 쓰이고(조인·`/admin/users/:id/suspend` 같은 관리자 전용
  라우트 등), 오직 **일반 로그인 사용자가 도달할 수 있는 URL**에만 `public_id`가 노출됩니다.
- 반대로 `/products/:id`는 그대로 순차 정수로 남겨뒀습니다 — 홈 화면 자체가 모든 활성 상품을
  이미 다 보여주므로(`GET /`), 상품 ID를 순회해서 얻을 수 있는 추가 정보가 없어 열거를 막을
  실익이 없기 때문입니다. 결제 `orderId`처럼 **애초에 목록으로 공개되지 않는** 자원만 불투명
  토큰을 씁니다.
- 이 변경은 인가 로직을 하나도 안 바꿨습니다 — `product.seller_id === req.user.id` 같은 검증은
  여전히 내부 정수 `id`로 이루어지고, `public_id`는 순전히 "URL에 어떤 값이 노출되는가"만
  바꿉니다. 즉 위 IDOR 설명의 결론("진짜 방어는 서버측 인가")은 그대로 유효하고, 이번 변경은
  그 위에 얹은 별개의 defense-in-depth입니다.

---

## 3. 구현

### 3.1 디렉토리 구조

```
secure-coding/
├─ app.js                 # Express 앱 조립 (미들웨어, 라우트, Socket.IO 초기화)
├─ server.js              # 엔트리포인트 (listen만 담당 — 테스트에서 app.js를 재사용하기 위해 분리)
├─ config.js              # 환경변수 로딩
├─ db/
│  ├─ schema.sql          # 테이블 정의
│  ├─ database.js         # better-sqlite3 연결 + 스키마 적용 + 경량 마이그레이션
│  ├─ sessionStore.js     # express-session용 커스텀 SQLite 스토어
│  ├─ seed.js             # 데모용 판매자 5명 + 상품 10개(실제 사진 포함) 시드 스크립트
│  └─ createAdmin.js      # 관리자 계정 생성/승격 스크립트 (`npm run create-admin`)
├─ seed-photos/           # 시드 스크립트가 사용하는 원본 상품 사진
├─ middleware/
│  ├─ auth.js             # 로그인 로더, requireLogin, requireAdmin, redirectIfLoggedIn
│  ├─ csrf.js             # CSRF 토큰 생성/검증
│  └─ upload.js           # multer 설정 (이미지 업로드)
├─ routes/                # auth.js, users.js, products.js, chat.js, admin.js, payments.js, favorites.js, notifications.js
├─ sockets/chat.js        # Socket.IO 인증, 메시지/알림 룸 관리, 스팸 rate limiting
├─ utils/                 # validators, moderation, chatRoom, chatProduct, rateLimiter, suspension, uploads, adminLog, toss, favorites, notifications, placeholderImage
├─ views/
│  ├─ admin/              # reports.ejs, users.ejs, trash.ejs, payments.ejs, logs.ejs, _nav.ejs
│  ├─ payments/           # checkout.ejs, success.ejs, fail.ejs, history.ejs
│  ├─ favorites.ejs       # 내 찜 목록
│  └─ notifications.ejs   # 내 알림 목록
├─ public/                # 정적 파일 (css, js, icon.png, manifest.json, 업로드된 이미지)
│  └─ js/                 # chat.js, checkout.js, socket-init.js(공유 소켓), notifications.js(실시간 토스트)
└─ test/                  # 자동화 테스트 (node:test)
```

### 3.2 핵심 기능 구현 메모

- **신고 임계치 처리** (`utils/moderation.js`): `db.transaction`으로 감싸 "신고 삽입 → 카운트
  증가 → 임계치 확인 → 상태 변경"을 하나의 원자적 트랜잭션으로 처리했습니다. 동시에 여러
  신고가 몰려도 카운트 누락/중복 차단 없이 일관되게 처리됩니다.
- **상품 목록/상세 분리**: 목록 쿼리(`SELECT id, name ...`)는 이름만 선택해 스펙("목록엔
  이름만") 요구를 DB 레벨에서부터 지켰습니다. 상세 쿼리는 `products JOIN users`로 판매자
  이름까지 함께 가져옵니다.
- **채팅방 인가**: `utils/chatRoom.js`의 `dm:<작은ID>-<큰ID>` 네이밍 규칙으로 방 이름 자체에서
  참여 가능한 두 사용자를 유도할 수 있게 해서, 별도 "방 참여자" 테이블 없이도 서버가
  `isUserAllowedInRoom()`으로 즉시 인가를 검증합니다.
- **세션 공유**: Socket.IO 미들웨어에서 Express의 세션 미들웨어를 그대로 재사용
  (`wrapExpressMiddleware`)해서 로그인 로직을 두 번 구현하지 않도록 했습니다.

### 3.3 보안 구현 상세

| 항목 | 구현 위치 | 내용 |
|---|---|---|
| 비밀번호 해싱 | `routes/auth.js`, `routes/users.js` | bcrypt, cost factor 12. 비밀번호 변경 시 현재 비밀번호 재확인 |
| SQL Injection 방지 | `db/*.js`, `routes/*.js` | 모든 쿼리는 better-sqlite3의 `?` 플레이스홀더 사용, 문자열 결합 쿼리 없음 |
| XSS 방지 | EJS 템플릿, `public/js/chat.js` | EJS `<%= %>`는 기본적으로 HTML 이스케이프; 소켓으로 받은 채팅 메시지는 `innerHTML` 대신 `textContent`/`createTextNode`로만 렌더링 |
| CSRF 방지 | `middleware/csrf.js` | 세션 기반 synchronizer token. 모든 폼에 hidden `_csrf` 필드 삽입, multipart 업로드는 multer 파싱 이후 별도 검증 (자세한 내용은 3.4 참고) |
| 세션 보안 | `app.js` | `httpOnly`, `sameSite=lax`, 프로덕션에서 `secure`, 로그인 시 `session.regenerate()`로 세션 고정(Session Fixation) 공격 방지 |
| 인가(Authorization) | `routes/products.js` | 상품 수정/삭제 전 `product.seller_id === req.user.id` 서버 측 검증 (403) |
| 파일 업로드 검증 | `middleware/upload.js` | MIME 화이트리스트(jpeg/png/webp/gif), 5MB 제한, 파일명은 서버가 `crypto.randomBytes`로 재생성 (경로 조작·원본 파일명 신뢰 안 함) |
| 로그인 정보 노출 최소화 | `routes/auth.js` | 아이디 존재 여부와 무관하게 동일한 에러 메시지("아이디 또는 비밀번호가 올바르지 않습니다") + 존재하지 않는 계정도 bcrypt.compare를 한 번 실행해 응답 시간 차이를 줄임 |
| 아이디/비밀번호 찾기도 계정 존재 여부를 숨김 | `routes/auth.js` | "아이디 찾기"는 이름+생년월일이 정확히 1건만 일치할 때만 노출(복수/0건 모두 동일한 실패 메시지). "비밀번호 찾기"는 아이디 없음/이메일 불일치/이메일 미등록 세 경우 모두 같은 문구·같은 처리 경로 — 로그인과 동일한 원칙(3.6 참고) |
| 비밀번호 재설정은 항상 새 무작위 값 발급 | `routes/auth.js`(`generateTempPassword`) | 기존 비밀번호는 bcrypt 해시라 복호화 자체가 불가능하므로 "찾기"가 아니라 "재발급" 구조. `crypto.randomBytes`로 만든 임시 비밀번호를 즉시 bcrypt 재해시하여 저장, 기존 비밀번호 정책과 동일한 문자 집합만 사용 |
| 아이디/비밀번호 찾기도 rate limit 적용 | `routes/auth.js` | `/register`, `/login`과 동일한 `authLimiter`(IP당 15분 기본 20회)를 `/find-id`, `/find-password`에도 적용해 이름·생년월일 무차별 대입이나 반복 재설정 요청을 제한 |
| Brute-force 방지 | `routes/auth.js` | `express-rate-limit`으로 로그인/회원가입에 15분당 기본 20회 제한 |
| 보안 헤더 | `app.js` | `helmet`으로 CSP, `X-Content-Type-Options`, `X-Frame-Options` 등 적용 |
| 신고 남용 방지 | `utils/moderation.js` | 자기 자신/자기 상품 신고 금지, 동일 대상 중복 신고 금지(DB `UNIQUE` 제약) |
| 휴면 계정 처리 | `middleware/auth.js`, `routes/auth.js` | 휴면 전환된 계정은 로그인 거부 + 세션이 남아있어도 다음 요청에서 자동 로그아웃 |
| 입력 검증 | `utils/validators.js` | 아이디/비밀번호/가격/상품명/설명/신고사유/채팅 메시지 길이·형식 서버 측 검증 (클라이언트 검증은 UX 보조용일 뿐 신뢰하지 않음) |
| 채팅 스팸(도배) 방지 | `utils/rateLimiter.js`, `sockets/chat.js` | 사용자당 10초에 10건 초과 시 서버가 저장/브로드캐스트를 거부하고 `chat:error`만 응답. 소켓이 아닌 로그인 사용자 ID 기준이라 재접속으로 우회 불가 (단일 프로세스 메모리 기반이라 다중 인스턴스 배포 시 공유 스토어로 교체 필요 — 6.2 참고) |
| 채팅-상품 연동 위조 방지 | `utils/chatProduct.js` | 채팅 메시지에 붙일 수 있는 "관련 상품" 태그는 실제로 그 상품의 판매자가 대화 참여자 두 명 중 하나일 때만 허용, 그 외에는 조용히 무시(메시지 자체는 정상 전송) |
| 관리자 권한 분리 | `middleware/auth.js`(`requireAdmin`), `db/schema.sql`(`users.role`) | `role`은 `'user'`/`'admin'` 두 값만 허용(CHECK 제약)하고 회원가입 폼에서는 절대 입력받지 않음(항상 DB 기본값 `'user'`) — 관리자 계정은 서버 콘솔에서 `npm run create-admin`으로만 생성 가능, 웹 폼으로는 만들 수 없음 |
| 정지 계정 강제 로그아웃 | `middleware/auth.js` | `suspended_until`이 현재 시각보다 미래인 계정은 요청마다 검사해 세션을 즉시 파기 — 정지 처리 후 이미 로그인되어 있던 세션도 다음 요청에서 바로 끊김 |
| 관리자 간 상호 보호 | `utils/moderation.js` | `suspendUserByAdmin()`이 대상의 `role`을 확인해 관리자 계정은 정지 대상에서 원천 제외(자기 자신 정지도 이 규칙으로 자동 차단) |
| 관리자 세션 단축 | `routes/auth.js` | 로그인한 계정이 `role === 'admin'`이면 세션 쿠키 `maxAge`를 24시간이 아닌 **2시간**으로 재설정. 관리자 세션이 탈취/방치됐을 때 노출 시간을 줄이기 위한 defense-in-depth |
| 관리자 전용 비밀번호 정책 | `utils/validators.js`(`isValidAdminPassword`) | 일반 계정(영문+숫자 필수, 10~100자)보다 엄격하게, 관리자는 대문자·소문자·숫자·특수문자를 **모두** 포함해 14~100자를 요구. 관리자 계정 생성(`db/createAdmin.js`)과 마이페이지 비밀번호 변경(`routes/users.js`) 양쪽에 동일하게 적용 |
| 관리자 비밀번호 강제 주기적 교체 | `middleware/auth.js`(`requireAdmin`), `utils/adminPasswordPolicy.js` | 관리자 비밀번호가 `password_changed_at` 기준 14일(`ADMIN_PASSWORD_MAX_AGE_DAYS`)을 넘기면, `/admin/*` 어떤 페이지에 접근하든 `/admin/force-password-change`로 강제 이동되고 비밀번호를 바꾸기 전까지는 다른 관리자 기능을 전혀 쓸 수 없음(안내/경고만 하는 방식이 아니라 실제로 차단). 기존 일반 계정을 관리자로 승격할 때도 `password_changed_at`을 `NULL`로 리셋해 즉시 새 비밀번호(강화된 정책 기준)를 강제함 — 승격 전 비밀번호는 관리자 정책으로 검증된 적이 없기 때문 |
| 파괴적 관리자 작업 재인증(step-up auth) | `routes/admin.js`(`verifyAdminPassword`) | **영구 정지**와 **휴지통 영구 삭제**는 로그인 세션만으로 부족하고, 그 자리에서 관리자 본인 비밀번호를 다시 입력해 `bcrypt.compare`로 검증해야 실행됨. CSRF 토큰은 "이 브라우저·이 세션에서 보낸 요청"만 보장하고 "지금 이 사람이 맞다"는 보장은 안 되므로, 가장 되돌리기 힘든 두 작업에만 추가 확인을 둠 |
| 상품 삭제의 가역성(소프트 삭제) | `routes/products.js`, `routes/admin.js` | 소유자/관리자 삭제 모두 실제로는 `deleted_at`만 채우는 소프트 삭제 — 공개 목록/상세/채팅 태그에서는 즉시 제외되지만 DB에는 남아 있어 관리자가 `/admin/trash`에서 실수를 되돌릴 수 있음. 정말로 지우려면 별도의 비밀번호 재확인이 필요한 "영구 삭제" 단계를 한 번 더 거쳐야 함 |
| 관리자 행위 감사 로그 | `utils/adminLog.js`, `db/schema.sql`(`admin_actions`) | 정지/해제/삭제/복구/영구삭제 등 상태를 바꾸는 관리자 작업마다 `admin_actions`에 누가·언제·무엇을·어떤 대상에 했는지 기록. `/admin/logs`에서 조회만 가능하고 수정/삭제 UI는 없음(추가/조회 전용) |
| 결제 금액 클라이언트 신뢰 안 함 | `routes/payments.js` | `POST /products/:id/buy`에서 결제할 금액은 항상 그 순간 `products.price`를 DB에서 다시 읽은 값을 사용 — 결제창에 표시되는 금액이든 폼 필드든 클라이언트가 보낸 값은 금액 결정에 전혀 쓰지 않음 (가격 조작/할인 위조 방지) |
| 결제는 서버-서버 승인으로만 확정 | `utils/toss.js`, `routes/payments.js` | 브라우저가 `successUrl`로 돌아온 것 자체는 결제 증거로 취급하지 않고, 시크릿 키로 인증한 서버 간 호출(`POST https://api.tosspayments.com/v1/payments/confirm`)이 성공해야만 `payments.status`를 `paid`로 바꾸고 판매자 잔액을 적립함 |
| 결제 콜백 위조 방지 | `routes/payments.js` | `/payments/success`에서 (1) 주문의 `buyer_id`가 현재 로그인한 사용자와 같은지, (2) 콜백의 `amount`가 주문 생성 시 저장해둔 금액과 같은지 먼저 확인하고, 둘 중 하나라도 다르면 Toss confirm API를 호출하지도 않고 즉시 거부 |
| 결제 재생(replay)·중복 적립 방지 | `routes/payments.js` | `orderId`는 매 주문마다 새로 생성되고 DB에 `UNIQUE` 제약이 걸려 있으며, `/payments/success`가 이미 `paid`인 주문에 대해 다시 호출되면(새로고침 등) 재적립 없이 그대로 성공 화면만 보여줌 (승인 처리·적립은 `db.transaction`으로 원자적 처리 — 판매완료 표시는 이 트랜잭션과 별개로 판매자가 직접 확인, 3.7 참고) |
| 판매완료 확인 대기 중 이중 판매 방지 | `routes/payments.js`(`getPendingPaidPayment`) | 결제는 `paid`로 확정됐지만 판매자가 아직 판매완료 처리를 안 한 상품도, `sold_at`이 비어 있다는 이유로 다른 사람이 또 결제하지 못하도록 `POST /products/:id/buy`에서 별도로 차단 (3.7 참고) |
| 찜 자기참조 방지 | `routes/favorites.js` | 본인 상품은 UI에 찜 버튼 자체를 숨기는 것에 더해, `POST /products/:id/favorite`를 직접 호출해도 서버가 `product.seller_id === req.user.id`면 저장을 거부(자작극으로 인기 상품처럼 보이게 하는 것 방지) |
| 후기(리뷰)는 실제 구매 건에만 작성 가능 | `routes/payments.js`, `db/schema.sql`(`reviews.payment_id UNIQUE`) | 아무나 아무 판매자에게 후기를 남길 수 있는 구조가 아니라, `POST /payments/:id/review`가 (1) 그 결제의 `buyer_id`가 로그인한 사용자와 같은지, (2) `status`가 `paid`인지, (3) 같은 결제에 이미 후기가 있는지를 순서대로 서버에서 확인한 뒤에만 저장 — `payment_id`에 `UNIQUE` 제약도 걸어 DB 레벨에서도 같은 거래에 후기가 두 번 쌓일 수 없게 이중으로 막음 (허위/도배 후기 방지) |
| 실시간 알림도 서버가 대상을 강제 | `sockets/chat.js`, `routes/payments.js`, `routes/favorites.js` | 알림은 각 소켓이 자신의 `user:<id>` 방에만 자동 참여되고, 다른 사용자의 방을 지정해서 들어갈 방법이 없음(방 이름에 자기 자신의 세션에서 유도한 ID만 사용) — 판매 알림은 항상 `payment.seller_id`, 찜 알림은 항상 `product.seller_id`가 소유한 방으로만 전송. 1:1 채팅 도착 표시(헤더 아이콘)도 같은 원리로, 메시지를 보낼 때 서버가 DM 방 이름에서 상대방 id를 직접 유도해 그 사람의 `user:<id>` 방으로만 `chat:new`를 쏨(`sockets/chat.js`) |
| 알림 내용도 XSS 이스케이프 | `views/notifications.ejs`, `public/js/notifications.js` | 서버 렌더링은 EJS `<%= %>`로 이스케이프하고, 실시간 토스트도 `textContent`로만 삽입 — 상품명처럼 사용자가 지은 문자열이 알림 메시지에 그대로 들어가므로 채팅과 동일한 원칙을 적용 |

### 3.4 CSRF와 파일 업로드가 만나는 지점에서 발견한 문제

구현 중, 전역 CSRF 미들웨어(`app.js`에서 모든 라우트보다 먼저 실행)가 `req.body`를
참조하는데, **multipart/form-data 요청은 이 시점에 아직 multer가 파싱하기 전이라
`req.body`가 비어 있어 CSRF 토큰을 읽을 수 없는** 문제를 테스트 중 발견했습니다.
(상품 등록/수정 폼은 이미지 업로드 때문에 multipart를 사용합니다.)

해결: `middleware/csrf.js`는 `Content-Type`이 `multipart/form-data`인 요청은 전역 검증을
건너뛰고, 대신 `routes/products.js`가 `multer` 파싱이 끝난 콜백 안에서
`verifyToken(req, req.body._csrf)`를 직접 호출해 검증합니다. (`middleware/csrf.js`,
`routes/products.js` 참고) 이 문제는 자동화 테스트를 작성하는 과정에서 실제 업로드
요청을 보내보며 발견했습니다 — 왜 수동/자동 테스트가 모두 필요한지 보여주는 사례라
기록해 둡니다.

### 3.5 최초 구현 이후 반영된 변경 사항

최초 구현 이후 실제 사용해보면서 요청받은 개선/버그 수정 이력입니다.

| 변경 | 내용 |
|---|---|
| 데모 시드 데이터 | `db/seed.js`로 판매자 5명 + 상품 10개를 자동 생성 (`npm run seed`). 처음엔 코드로 생성한 단색 PNG를 썼다가, 실제 상품 사진 10장을 받아 `seed-photos/`에 보관하고 실제 업로드와 동일한 방식(랜덤 파일명 재생성)으로 반영하도록 교체 |
| 홈 화면 썸네일 | 최초에는 스펙대로 상품명만 목록에 노출했으나, 요청에 따라 각 상품 카드에 썸네일 이미지를 추가 (`views/index.ejs`, `.product-grid` CSS) |
| 브랜드명 변경 | "소소마켓" → "천둥장터"로 전체 교체, 하단 푸터의 학습용 프로젝트 문구 제거 |
| **버그 수정: DM 대화 상대 목록이 항상 비어 보임** | `routes/chat.js`의 `listDmPartners` 쿼리가 `better-sqlite3`의 숫자 바인딩 방식(정수를 REAL로 바인딩) 때문에 `LIKE 'dm:%-14'` 패턴이 실제로는 `'dm:%-14.0'`으로 만들어져 항상 매칭에 실패했던 문제. `CAST(? AS INTEGER)`로 수정하고 회귀 테스트 추가 (자세한 내용은 4.4 참고) |
| 채팅-상품 연동 | 상품 상세 페이지에서 채팅을 걸면(`?product=<id>`) 채팅방에 "관련 상품" 배너와 메시지별 태그가 표시되도록 추가. 서버가 그 상품이 실제 대화 참여자 소유인지 검증 (`utils/chatProduct.js`) |
| 채팅 UI 좌우 정렬 | 내가 보낸 메시지는 오른쪽(초록 말풍선), 상대 메시지는 왼쪽(흰 말풍선)에 배치되도록 `chat-msg--mine` / `chat-msg--theirs` 클래스와 flex 레이아웃 적용 |
| 채팅 Rate Limiting 추가 | 아래 4.2 체크리스트 감사 중 "실시간 채팅 Rate Limiting" 항목이 미구현 상태임을 발견하여 `utils/rateLimiter.js` + `sockets/chat.js`에 사용자당 10초/10건 제한을 새로 구현 |
| 비밀번호 규칙 강화 | 길이만 검증하던 것을 아이디처럼 문자 집합 자체를 제한하도록 변경: 영문/숫자/특수문자(`!@#$%^&*_+=?-`)만 허용, 8자 → **10자 이상**으로 상향 (`utils/validators.js`) |
| 아이디 최소 길이 상향 | 3자 → **8자 이상**으로 변경 (`utils/validators.js`, `views/register.ejs`) |
| **관리자 기능 추가** | `users.role`(`user`/`admin`) 도입. 관리자 전용 신고 관리 화면(`/admin/reports`)에서 신고 내역을 보고 그 자리에서 대상 상품을 삭제하거나 대상 사용자를 정지(3일/7일/30일/180일/영구)·정지 해제할 수 있음. 관리자 계정은 웹 회원가입으로 만들 수 없고 `npm run create-admin`으로만 생성. 6.2에 적어뒀던 "관리자 도구 부재" 제한사항을 해소 |
| **상품 삭제 소프트 삭제 + 휴지통** | 관리자가 삭제한 상품을 실수로 되돌릴 수 없던 문제를 지적받아, 삭제를 `deleted_at` 컬럼만 채우는 소프트 삭제로 전환. `/admin/trash`에서 복구하거나(원상 복구) 비밀번호 재확인 후 영구 삭제까지 선택 가능. 소유자 본인의 삭제도 동일하게 소프트 삭제로 통일 |
| **회원 관리 화면 추가** | "정지 기능이 어디 있는지 안 보인다"는 지적을 받아, 신고당한 사용자만 정지할 수 있던 것을 `/admin/users`에서 신고 이력과 무관하게 전체 회원을 보고 바로 정지/해제할 수 있도록 확장 |
| **관리자 계정 보안 강화** | "관리자 계정 관리가 허술하다"는 지적에 대응해 세 가지 추가: (1) 관리자 세션은 2시간으로 단축(일반 계정은 24시간), (2) 영구 정지·영구 삭제처럼 되돌릴 수 없는 작업은 관리자 비밀번호 재확인(step-up auth) 필수, (3) `/admin/logs`에 모든 관리자 작업(누가/언제/무엇을/어디에)을 남기는 감사 로그 신설 |
| 정지 기간 표시 | 정지된 계정이 언제까지인지 안 보인다는 지적을 받아, 회원 관리·신고 관리 화면에 "정지 중 · 2일 5시간 남음 (해제 예정: YYYY-MM-DD HH:mm UTC)" 또는 "영구 정지"를 표시하도록 `utils/suspension.js`에 `describeSuspension()` 추가 |
| 관리자 확인용 비밀번호 문구 통일 | step-up auth 입력창의 placeholder를 "관리자 확인용 비밀번호 입력"으로 통일 |
| **상품 검색 추가** | 홈 화면에 `?q=` 기반 상품명 검색 폼 추가 (`routes/products.js`, `views/index.ejs`) |
| **토스페이먼츠 연동 상품 결제 추가** | "유저 간 송금" 요구사항을 "구매자가 토스페이먼츠로 결제 → 판매자 플랫폼 잔액 적립" 흐름으로 구현(1.7 참고). `users.balance`, `products.sold_at`, `payments` 테이블 신설. 결제 승인은 반드시 서버-서버 confirm 호출로만 확정하고, 금액은 항상 서버가 DB에서 다시 읽은 값만 사용 |
| **관리자 거래 내역 탭 추가** | "관리자가 플랫폼의 모든 요소를 관리할 수 있어야 함" 요구사항에 맞춰 `/admin/payments`에서 플랫폼 전체 결제 내역을 조회할 수 있도록 관리자 콘솔에 5번째 탭 추가 |
| **찜(위시리스트) 기능 추가** | `favorites` 테이블 신설. 상품 상세 페이지에 찜하기/찜 해제 버튼과 찜 수 표시, `/favorites`에서 내가 찜한 상품 목록 조회. 본인 상품은 UI와 서버 양쪽에서 찜 대상에서 제외 |
| **결제 완료 판매자 알림 추가** | `notifications` 테이블 + Socket.IO 실시간 푸시 신설. 결제가 확정되는 순간(잔액 적립과 같은 트랜잭션 직후) 판매자에게 "OO 상품이 판매되어 N원이 적립되었습니다" 알림을 만들고, 판매자가 현재 접속 중이면 우측 상단에 토스트로 즉시 표시, 오프라인이었다면 `/notifications`에서 다음 로그인 때 확인 가능. 채팅과 알림이 소켓 연결을 하나만 공유하도록 `public/js/socket-init.js`로 정리 |
| **버그 수정: 알림 배지 렌더링이 CSRF 거부 응답을 500으로 깨뜨림** | 알림 미확인 개수(`unreadNotifications`)를 계산하는 미들웨어를 CSRF 검증 **뒤**에 등록했더니, CSRF가 거부한 요청(`middleware/csrf.js`가 곧바로 `error` 템플릿을 렌더링)에서는 이 미들웨어가 실행되지 않아 `header.ejs`가 정의되지 않은 변수를 참조해 500 에러로 죽는 문제를 테스트 중 발견. 미들웨어를 CSRF 검증보다 앞으로 옮기고, `header.ejs`에도 `flash`와 동일하게 `typeof` 방어 코드를 추가해 이중으로 막음 |
| 사이트 파비콘/홈 화면 아이콘 추가 | 전달받은 `icon.png`(천둥 모티브, 400×400)를 `public/icon.png`로 배치하고 `<link rel="icon">`, `<link rel="apple-touch-icon">`, `manifest.json`(`<link rel="manifest">`)을 연결해 브라우저 탭 아이콘과 모바일 "홈 화면에 추가" 아이콘에 모두 반영 |
| 찜하기를 새로고침 없이 처리 | 찜/찜 해제가 일반 `<form>` 제출이라 페이지가 매번 새로고침되던 것을, `fetch` 기반 토글 버튼(`public/js/favorite.js`)으로 교체 — 서버는 `Accept: application/json`이면 리다이렉트 대신 JSON(`{ favorited, count }`)을 응답하고, 버튼 텍스트와 찜 수만 그 자리에서 갱신됨. 폼 기반 경로도 그대로 남겨둬 JS가 꺼진 환경에서는 기존처럼 동작 |
| 로그아웃 버튼 호버 스타일 수정 | `.link-button`(로그아웃)이 마우스를 올렸을 때 텍스트를 다 못 덮는 좁은 초록 박스가 뜨던 문제 — 원인은 `.link-button`(특이도 0,1,0)의 `background: none`이 더 구체적인 `button:hover`(특이도 0,1,1) 규칙에 밀려 항상 적용되던 것. `.link-button`에 여백/둥근 모서리를 주고 `.link-button:hover`를 명시적으로 정의해 텍스트를 넉넉히 감싸는 박스로 교체 |
| **상품 사진 여러 장 업로드** | 상품당 사진 1장 → 최대 12장으로 확장. `product_images` 테이블 신설(상품별 순서 `position` 포함), `products.image_path`는 대표 사진 경로로 서버가 항상 동기화. 등록/수정 폼은 미리보기 썸네일 그리드(`public/js/imageUploader.js`)로 교체해 파일명 대신 실제 이미지가 보이고, 개별 삭제·클릭으로 대표 사진 지정이 가능. 수정 시 기존 사진 유지/삭제/신규 추가 조합은 `imageOrder` 토큰 목록으로 서버에 전달되고, 서버가 각 이미지 id의 소유권을 재검증 후 위치를 재계산 |
| **택배 거래/배송비 옵션 추가** | 상품 등록/수정 폼에 "택배 거래 가능 여부"(예/아니오)와, "예"일 때만 나타나는 "배송비 포함/별도" 필드 추가. `products.parcel_delivery`/`shipping_fee_included` 컬럼 신설(둘 다 DB `CHECK` 제약으로 0/1만 허용), `isValidDeliveryOption()`으로 "예인데 배송비 미선택" 같은 조합을 서버가 거부. 상품 상세 페이지에 구매자용으로 노출 |
| **찜 시 판매자에게 알림** | `POST /products/:id/favorite`에서 결제 알림과 동일한 패턴으로 `createNotification()` + Socket.IO 실시간 푸시 추가. 상품 카드(홈/찜 목록/프로필)에도 로그인한 사용자 기준으로 찜 여부를 하트(🤍/💛)로 표시 |
| 채팅/알림 아이콘 및 실시간 상태 표시 | 헤더의 "전체 채팅"/"알림" 텍스트 링크를 아이콘으로 교체. 안 읽은 알림이 있으면 알림 아이콘이, 내가 보고 있지 않은 DM 방에 새 메시지가 오면 채팅 아이콘이 실시간으로 강조 아이콘으로 바뀜(`sockets/chat.js`가 발신자 세션에서 유도한 수신자 id로만 `chat:new`를 쏨 — 3.3 "실시간 알림도 서버가 대상을 강제" 참고) |
| **버그 수정: 삭제된 상품이 판매자 프로필에 계속 노출** | `routes/users.js`의 `listProductsBySeller` 쿼리가 `status = 'active'`만 확인하고 `deleted_at IS NULL`을 빠뜨려서, 판매자가 소프트 삭제(휴지통 이동)한 상품이 `/users/:id` 공개 프로필에는 계속 표시되던 문제. 쿼리에 `deleted_at IS NULL` 조건을 추가하고 상품 썸네일도 함께 표시하도록 개선 |
| **판매자 후기/별점 기능 추가** | "다른 사람들에게 후기와 별점을 남기고 싶다"는 요청으로 `reviews` 테이블 신설. 실제로 그 판매자에게서 **결제 완료(`paid`)된 거래**를 한 구매자만 `/payments/history`에서 별점(1~5)+후기를 남길 수 있고, 같은 거래에는 한 번만 작성 가능(서버 검증 + DB `UNIQUE` 제약 이중 방어). 상품 상세 페이지의 판매자 이름 옆과 `/users/:id` 프로필 페이지(평균 별점 + 받은 후기 전체 목록)에 노출 |
| **아이디/비밀번호 찾기 추가** | 회원가입에 이름·생년월일·이메일 입력을 추가하고, `/find-id`(이름+생년월일로 본인 확인 후 아이디 화면 표시)와 `/find-password`(아이디+이메일 확인 후 임시 비밀번호를 이메일로 발송)를 신설. SMTP가 설정되지 않았으면 토스페이먼츠 키 미설정 때와 같은 방식으로 "개발 모드" 안내와 함께 화면에 임시 비밀번호를 직접 보여줌(`utils/mailer.js`). 기존 가입자는 이름/생년월일이 없어 "아이디 찾기"를 쓸 수 없었는데, 랜덤 값으로 백필하여 컬럼을 항상 채워두되(3.6 참고) 실제 찾기 기능은 신규 가입자부터 정상 동작 |
| 생년월일 입력을 년/월/일 3칸으로 분리 | `<input type="date">` 하나 대신 "0000년 00월 00일"처럼 보이도록 연도·월·일 입력칸 3개(`views/partials/birthDateFields.ejs`)로 교체. 서버(`routes/auth.js`의 `combineBirthDate()`)가 세 값을 0으로 패딩해 `YYYY-MM-DD`로 합친 뒤 기존 `isValidBirthDate()`로 그대로 검증 — DB 컬럼/검증 로직은 변경 없음 |
| 비밀번호 입력 시 실시간 강도 표시 + 확인란 일치 여부 표시 | 회원가입/마이페이지 비밀번호 입력창에 타이핑하는 즉시 강도 막대(길이·문자 종류 조합 기반, `public/js/passwordStrength.js`)와, 확인란에는 "✓ 일치합니다"/"✗ 일치하지 않습니다"를 실시간으로 보여줌. 순수 화면단 UX 보조 기능이며 실제 검증은 서버가 그대로 다시 함 |
| **버그 수정: 비밀번호 정책이 문자 "허용 집합"만 검사하고 조합은 강제하지 않음** | "숫자가 필수 아니야?"라는 질문으로 발견 — 기존 `PASSWORD_RE`는 영문/숫자/특수문자를 허용은 하지만 실제로 포함을 강제하진 않아서, `abcdefghij`처럼 영문자로만 이루어진 비밀번호도 통과했음(안내 문구는 "영문/숫자/특수문자"를 요구하는 것처럼 보였는데 실제 동작과 달랐음). 정규식에 `(?=.*[A-Za-z])(?=.*[0-9])` lookahead 두 개를 추가해 영문 1자 이상 + 숫자 1자 이상을 실제로 강제하도록 수정 (`utils/validators.js`), 회원가입·마이페이지·관리자 계정 생성 스크립트의 안내 문구도 함께 수정 |
| 아이디도 영문+숫자 조합을 실제로 강제 | 같은 지적을 아이디에도 적용해달라는 요청 — `USERNAME_RE`도 비밀번호와 동일하게 "허용 문자 집합"만 검사하고 있어서 `abcdefgh`(영문만)나 `12345678`(숫자만)도 통과했음. 다만 아이디는 URL·채팅·프로필 등에서 공개로 노출되는 값이라 비밀번호처럼 "복잡할수록 브루트포스에 강해지는" 보안적 의미는 없음(실제 로그인 보안은 비밀번호가 담당) — 그럼에도 요청에 따라 동일한 lookahead 패턴으로 영문 1자 이상 + 숫자 1자 이상을 강제하도록 통일 (`utils/validators.js`). 기존 테스트 계정 아이디 다수가 영문자로만 되어 있어 테스트 코드도 함께 갱신(밑줄만으로 된 아이디는 여전히 거부됨) |
| 마이페이지 가입일에서 시간 제거 | `/mypage`의 "가입일" 표시가 `2026-07-22 13:18:52`처럼 시:분:초까지 나오던 것을 `created_at.slice(0, 10)`으로 날짜만(`2026-07-22`) 보이게 축약. 다른 사람 프로필(`/users/:id`)이나 관리자 화면의 타임스탬프는 그대로 둠(정렬/감사 목적상 시간까지 필요) |
| **프로필/채팅 URL의 순차 ID를 불투명 ID로 교체** | "URL에 유저 관련 정보를 하나도 안 넣고 싶다"는 요청 — `users.public_id`(64비트 무작위 16진수) 신설, `/users/:id`·`/chat/dm/:id`가 이제 이 값만 받도록 변경(`routes/users.js`, `routes/chat.js`, `utils/publicId.js`). 순차 정수 `id`를 그대로 두면 `/users/1`부터 순회해 전체 회원 명단을 긁어갈 수 있다는 지적에 따른 것으로, 인가 로직 변경은 없고(내부적으로는 여전히 정수 `id`로 소유권 검사) 오직 URL에 노출되는 값만 바꾼 defense-in-depth(2.5 참고). `/admin/users/:id/suspend` 같은 관리자 전용 라우트와 `/products/:id`는 그대로 정수 유지(전자는 일반 사용자가 도달 불가, 후자는 홈 화면이 이미 전체 목록을 공개하므로 열거를 막을 실익이 없음). 기존 계정은 서버 재시작 시 자동으로 `public_id`가 백필됨 |
| **관리자 비밀번호 정책 강화 + 강제 주기적 교체** | "관리자 계정은 다른 계정보다 보안을 더 강하게 하고 싶다"는 요청 — (1) 관리자 비밀번호는 대문자·소문자·숫자·특수문자를 모두 포함한 14자 이상(일반 계정은 영문+숫자만 필수인 10자 이상)으로 정책을 분리(`isValidAdminPassword`), (2) `password_changed_at`을 추적해 14일이 지나면 `requireAdmin`이 모든 관리자 페이지 요청을 `/admin/force-password-change`로 강제 리다이렉트 — 안내만 하는 게 아니라 비밀번호를 바꾸기 전까지 실제로 다른 기능을 못 씀. 기존 계정을 관리자로 승격할 때도 승격 즉시 새 비밀번호를 강제하도록 `password_changed_at`을 초기화(`db/createAdmin.js`) |
| **결제 완료 시 자동 판매완료 처리를 제거하고 판매자 확인 절차로 변경** | "계좌로 돈 들어오면 왜 바로 판매완료가 뜨냐"는 지적 — 기존에는 Toss 결제가 확정되는 순간(`routes/payments.js`의 `applyPaidOutcome`) 잔액 적립과 함께 `products.sold_at`도 자동으로 채워졌음. 이제 결제 확정 시에는 **잔액 적립만** 자동으로 하고, 상품을 판매완료 처리할지/게시글을 삭제할지는 판매자가 직접 결정하도록 분리. 결제가 확정되면 판매자에게 알림이 가고(`"OO" 상품이 결제되어 N원이 적립되었습니다. 판매완료 처리하고 게시글을 삭제하시겠습니까?`), 그 상품 페이지에 확인 배너가 떠서 "예, 판매완료 처리"를 누르면 그제서야 `sold_at`+`deleted_at`이 함께 설정됨(`POST /products/:id/confirm-sale`, 소유자만 가능). 확인 대기 중에도 다른 사람이 같은 상품을 또 결제할 수는 없도록(이중 판매 방지) `POST /products/:id/buy`에 "이미 결제 완료(paid)된 주문이 있으면 차단" 체크를 추가 |
| 결제 대기(확인 전) 상품에 "거래중" 배지 표시 | 위 항목의 후속 요청 — 결제는 됐지만 판매자가 아직 확인 전인 상품은(재구매는 막혀 있어도) 다른 사람 눈에는 그냥 평범한 판매중 상품처럼 보이던 문제. 홈 화면/검색/찜 목록 카드와 상품 상세 페이지 제목 옆에 주황색 "거래중" 배지를 추가(상품이 이미 `paid` 상태 결제를 갖고 있으면 표시, `EXISTS(...)` 서브쿼리로 목록 쿼리에서 함께 계산). 거래중인 상품 상세 페이지에서는 다른 사용자에게 "구매하기" 버튼도 숨김 |
| **버그 수정: 임시 비밀번호에 `&`가 섞이면 개발 모드 화면에서 로그인 불가** | 자동화 테스트를 반복 실행하다가 약 4번에 1번꼴로 "방금 발급한 임시 비밀번호로 로그인"이 실패하는 것을 발견. 원인은 임시 비밀번호 생성 문자 집합에 `&`가 포함돼 있었는데, 개발 모드 화면(`findPassword.ejs`)은 XSS 방지를 위해 EJS `<%= %>`(자동 이스케이프)로 렌더링하다 보니 `&`가 화면에 `&amp;`라는 **글자 그대로** 표시되고, 그 문자열을 그대로 복사해 로그인하면 실제 저장된 비밀번호(이스케이프 안 된 원래 `&`)와 달라 실패하는 것이었음. 이스케이프를 끄는 대신(XSS 위험 재도입) 임시 비밀번호 생성 문자 집합에서 `&`를 아예 제외하는 쪽으로 수정 (`routes/auth.js`의 `TEMP_PASSWORD_CHARS`) |
| **결제 전 배송 정보 입력 + 기본 배송지 저장 추가** | "결제하기 전에 이름/주소/전화번호/요청사항을 입력받아 판매자가 볼 수 있게 해달라"는 요청 — `구매하기`가 곧장 결제창으로 가던 것을, 배송 정보 입력 폼(`GET /products/:id/buy`)을 한 단계 거치도록 분리(3.8 참고). 입력한 정보는 `payments` 테이블에 주문별 스냅샷으로 저장되어 `/payments/history`에서 판매자·구매자 모두 확인 가능. "기본 배송지로 저장" 체크 시 `users.default_*`에 저장되어 다음 구매 폼에 자동으로 채워짐 — 마이페이지에서도 직접 조회/수정/삭제 가능 |
| 주소 입력에 우편번호 검색(카카오/다음 우편번호 서비스) 연결 | 주소를 직접 타이핑하던 것을, "주소 검색" 버튼을 누르면 뜨는 다음(카카오) 우편번호 검색 팝업으로 도로명주소를 채우도록 개선(`public/js/addressSearch.js`). 결제 배송 정보 폼과 마이페이지 기본 배송지 양쪽에 동일하게 적용 |
| **버그 수정: 주소 검색 팝업이 "이 콘텐츠는 차단되어 있습니다" CSP 오류로 안 뜸** | 위 우편번호 검색 팝업을 붙이면서 `daum.Postcode().open()`이 새 브라우저 창을 띄우는 방식이라고 착각해 `script-src`에만 `https://t1.daumcdn.net`을 허용했는데, 실제로는 현재 페이지 위에 `<iframe>`으로 팝업 레이어를 얹는 방식이라 `frame-src`가 막고 있었음(2.5의 CSP 화이트리스트 방식 그대로 적용된 것 — 허용 안 한 출처는 기본적으로 막힘). 처음엔 `frame-src`에 `https://postcode.map.daum.net`만 추가했는데, 실제 iframe은 `postcode.map.kakao.com`에서 뜨는 것으로 확인되어(다음→카카오 도메인 통합 과정이라 스크립트 버전에 따라 둘 중 하나를 쓸 수 있어 보임) 두 출처 모두 허용하도록 수정 (`app.js`) |
| **상세 주소를 별도 입력칸으로 분리** | "상세 주소는 아래 칸 따로 만들어서 입력하게 해달라"는 요청 — 그동안은 우편번호 검색으로 채운 도로명주소 뒤에 동/호수 등 상세 주소를 사용자가 같은 칸에 이어서 타이핑해야 했음. `users.default_address_detail`, `payments.shipping_address_detail` 컬럼을 새로 만들어 검색으로 채워지는 기본 주소와 사용자가 직접 입력하는 상세 주소를 처음부터 별개 컬럼으로 저장(`isValidAddressDetail`, 선택 입력·100자 이하). 문자열을 합쳤다가 나중에 다시 나누는 방식 대신 애초에 컬럼을 분리한 이유는, 검색으로 기본 주소만 새로 바꿔도 상세 주소가 실수로 같이 지워지거나 뒤섞이는 일을 원천적으로 막기 위함. 거래 내역 화면에는 조회 시에만 두 값을 이어붙여 한 줄로 보여줌(`views/payments/history.ejs`) |
| 연락처 입력칸 크기 및 배송 정보 폼 좌우 여백 수정 | 두 가지 사소한 스타일 버그를 함께 수정: (1) 공용 입력창 너비 규칙(`input[type=text], ...`)에 `input[type=tel]`이 빠져 있어 연락처칸만 브라우저 기본 크기(작게)로 보이던 것을 규칙에 추가해 다른 입력칸과 같은 너비로 통일. (2) 배송 정보 입력 폼이 `.card--narrow`(최대 420px)로 감싸여 있어 넓은 화면에서 양옆에 불필요한 공백이 크게 남던 것을, 로그인/회원가입 화면과 동일한 방식(`.card` + 내부 `.form-centered`)으로 바꿔 카드는 화면을 채우되 입력칸 자체 너비(560px)는 과도하게 늘어나지 않도록 함 |
| 배송 정보 입력 화면의 상품 정보 박스 개선 | 위 폭 수정으로 카드 자체가 넓어지면서 안에 있던 상품 정보 박스(`.checkout-summary`)까지 같이 가로로 길게 늘어나 버려서, 이 박스에는 별도로 `max-width`(420px → 요청에 따라 520px로 재조정)를 줘서 다시 적당한 크기로 가운데 정렬. 요청에 따라 상품 사진도 함께 보이도록 `product.image_path`를 썸네일로 추가(`views/payments/shippingInfo.ejs`) |
| 배송 정보 입력 폼의 "다음(결제하기)" 버튼 오른쪽 정렬 | 기본 `<button>`은 `inline-block`이라 왼쪽에 붙어 있던 것을, 위 텍스트박스들의 오른쪽 끝(폼의 `max-width: 560px` 경계)에 맞춰지도록 `.button--align-end`(`display: block; margin-left: auto;`) 클래스를 이 버튼에만 적용 — 다른 페이지의 제출 버튼 정렬에는 영향 없음 |
| **결제 완료 후 판매자가 "판매 취소(나중에)"를 선택하면 판매중으로 되돌리고 재구매 가능하게 함** | "나중에를 눌렀는데 왜 아무 반응이 없냐"는 지적으로 시작 — 기존 "나중에" 버튼은 그냥 같은 페이지로 돌아가는 링크라 실제로는 아무 상태도 바뀌지 않았음(배너가 계속 다시 뜨는 것도 당연한 동작이었음). 사용자에게 "나중에를 누르면 재고가 남았다는 뜻이니 모든 화면에서 거래중 표시가 사라지고 재구매도 가능해야 한다"는 의도를 확인받아, `POST /products/:id/decline-sale`을 신설(`routes/products.js`, 판매자 본인만 가능): 결제로 적립됐던 금액을 판매자 잔액에서 되돌리고(`balance = balance - amount`, `users.balance`의 기존 `CHECK (balance >= 0)`이 안전판), `payments.status`를 새 값 `'cancelled'`로 바꿈. 이 상태는 "거래중" 판정 쿼리(`EXISTS(... WHERE status = 'paid')`)에 더 이상 걸리지 않으므로 거래중 배지가 모든 화면에서 자동으로 사라지고, 이중 구매 방지 체크(`getPendingPaidPayment`)도 함께 풀려 누구나 다시 구매를 시도할 수 있음. 구매자에게는 주문이 취소됐다는 알림을 발송. 3.9에 이 결정의 상세 배경(잔액 정합성, SQLite `CHECK` 제약 변경 방법)을 남김 |
| **버그 수정: `CHECK` 제약 마이그레이션이 `reviews`의 외래키를 깨뜨림** | 위 `payments.status` `CHECK` 제약을 넓히려고 `ALTER TABLE payments RENAME TO payments_old_pre_cancelled`를 실행했는데, SQLite 3.25+ 는 테이블 이름을 바꿀 때 **그 테이블을 참조하는 다른 테이블의 외래키 정의까지 자동으로 따라서 고쳐씀** — `reviews.payment_id`의 `REFERENCES payments(id)`가 조용히 `REFERENCES payments_old_pre_cancelled(id)`로 바뀌어버렸고, 마이그레이션 마지막 단계에서 그 임시 테이블을 지우자 `reviews`에 존재하지 않는 테이블을 가리키는 외래키만 남아 이후 모든 후기 작성(`INSERT INTO reviews`)이 깨지는 상태가 됐음. 실제 개발 DB에 마이그레이션을 실행하고 나서야 발견(`utils/reviews.js` 로드 시점에 `no such table: payments_old_pre_cancelled` 에러). `PRAGMA legacy_alter_table = ON`으로 이름 변경 중 자동 외래키 재작성을 끄고(`db/database.js`), 손상된 개발 DB의 `reviews`(당시 0행)는 재생성해서 복구. 재발 방지를 위해 오래된 스키마를 흉내 낸 임시 DB로 마이그레이션 전체를 재현·검증하는 절차를 거침 |
| **버그 수정: 채팅 알림 아이콘이 라이브 소켓 이벤트를 놓치면 영영 안 뜸** | "다른 사람이 채팅을 보내도 아이콘이 안 바뀐다"는 지적 — 서버가 `chat:new` 이벤트를 올바르게 보내는지 직접 소켓을 붙여 확인해봐도 문제가 없었는데, 실제 브라우저 두 개로는 재현됐음. 원인은 채팅 아이콘이 알림 벨과 달리 DB에 근거한 "안 읽음" 상태가 전혀 없이 **그 순간 탭이 소켓에 연결되어 라이브 이벤트를 받는 경우에만** 작동했던 것 — 메시지가 온 시점과 확인하는 시점 사이에 새로고침/페이지 이동/재연결이 끼면 영영 놓침. `chat_reads` 테이블(사용자별 방마다 마지막으로 읽은 메시지 id)을 신설해 `GET /chat/dm/:publicId` 방문 시 읽음 처리하고, 홈 화면을 포함한 모든 페이지에서 서버가 매번 "안 읽은 DM이 있는가"를 다시 계산해 아이콘을 결정하도록 변경(`utils/chatReads.js`, `app.js`) — 알림 벨과 동일한, 소켓 연결 여부와 무관하게 항상 정확한 패턴으로 통일. 라이브 이벤트(`chatAlert.js`)는 지금 열려 있는 탭의 즉시 업데이트용 보조 수단으로 격하. 자세한 배경은 3.10 참고 |
| **채팅 목록에 대화 상대별 안 읽은 개수 배지 추가** | "채팅 안에 들어가서 알림이 오면 빨간 원 안에 몇 개 왔는지 채팅 온 사람 옆에 표시해달라"는 요청(참고 화면: 당근/번개장터류 앱의 대화 목록 빨간 동그라미 배지) — `/chat`, `/chat/dm/:publicId`의 왼쪽 "대화 상대" 목록에서 각 상대방 이름 옆에 그 사람과의 안 읽은 메시지 개수를 빨간 원형 배지로 표시. 바로 위 항목에서 만든 `chat_reads`(마지막으로 읽은 메시지 id) 인프라를 그대로 재사용해 대화방별 안 읽은 개수를 집계(`utils/chatReads.js`의 `unreadCountsByRoom`, 3.10 참고) — 헤더의 단순 "안 읽음 있음/없음"과 같은 원리를 상대방별 정확한 숫자로 확장한 것. 현재 보고 있는 상대방의 배지는 그 스레드를 여는 순간(`markRoomRead`) 곧바로 사라지고, 다른 상대방의 배지는 영향받지 않음 |
| **로그인 아이디 대신 직접 정한 "표시 이름"이 보이도록 변경** | "사람이 아이디로 보이는 게 아니라 각자 이름을 정해서 그 이름으로 보이게, 아이디는 로그인 정보라 보안을 위해서"라는 요청 — 그동안 채팅 상대 목록, 채팅 메시지 발신자, 상품 상세의 판매자명, 거래 내역의 구매자/판매자명, 후기 작성자명, 공개 프로필 페이지, 찜 알림, 헤더의 "마이페이지 (...)"까지 전부 `users.username`(로그인 아이디)을 그대로 노출하고 있었음. `users.display_name` 컬럼을 신설해 회원가입 때 필수로 입력받고(`isValidDisplayName`, 한글/영문/숫자 2~20자, 밑줄 등 특수문자는 아이디와 달리 허용 안 함) 마이페이지에서 언제든 수정 가능하게 만든 뒤, 위에 나열한 모든 곳의 SQL을 `users.username` 대신 `users.display_name`을 조회하도록 교체(`routes/chat.js`, `sockets/chat.js`, `routes/products.js`, `routes/payments.js`, `routes/favorites.js`, `utils/reviews.js`, `routes/users.js`, `views/partials/header.ejs`). 로그인/회원가입 폼의 아이디 입력칸, 마이페이지의 "아이디: ..." 표시, 관리자 화면(신고 관리·회원 관리·결제 내역)은 그대로 실제 아이디를 보여줌 — 관리자는 모더레이션을 위해 실제 계정 식별자가 필요하고, 본인 계정 정보는 본인에게 노출돼도 문제가 없기 때문. `display_name`은 로그인 아이디와 달리 고유할 필요가 없는 단순 별명이라 UNIQUE 제약을 걸지 않음. 채팅 메시지의 "내가 보낸 메시지인지" 판정도 원래 `sender_name === 내_아이디` 문자열 비교였는데, 표시 이름은 중복이 허용되므로 그대로 두면 동명이인의 메시지를 내가 보낸 것처럼 잘못 표시할 수 있었음 — 어차피 소켓 메시지 페이로드에 항상 포함돼 있던 `sender_id`(숫자 id) 비교로 바꿔 이 문제를 원천 차단(`public/js/chat.js`, `views/chat/*.ejs`). 기존 계정은 서버 재시작 시 `display_name`이 비어 있으면 현재 아이디값으로 백필되어(마이페이지에서 언제든 변경 가능) 갑자기 이름이 사라지지 않도록 함 |
| 채팅창 레이아웃 조정 + 대화 상대 행 전체 클릭 가능 + 아이콘 즉시 복구 | 세 가지 요청을 함께 처리: (1) 채팅 메시지 박스(`.chat-messages`)와 입력창 크기를 여러 차례 요청에 맞춰 조정(최종: 메시지 박스 최대 760px 폭·500px 높이, 전송 버튼은 입력창 오른쪽에 나란히, 입력창은 공용 `input[type=text]` 규칙의 `max-width: 560px`를 개별적으로 풀어 컨테이너 폭까지 늘어나도록 함 — 이 캡이 걸려 있던 걸 놓쳐서 컨테이너만 넓히고 입력창은 안 넓어지는 시행착오가 한 번 있었음). (2) 대화 상대 목록에서 이름 글자 위에만 있던 링크를 상대방 행 전체(배지 포함 여백까지)를 감싸는 `<a class="chat-partner-link">`로 확장해 이름 근처 아무 곳이나 눌러도 그 채팅방으로 들어가게 함 — "전체 채팅" 행만 따로 위로 당겨달라는 후속 요청은 `position: relative` 오프셋으로 그 행만 움직이고 아래 상대방 행들의 위치는 그대로 유지(음수 `margin-top`을 썼다면 뒤따르는 형제 요소들도 같이 밀려 올라갔을 것). (3) **버그 수정**: DM 방을 열면 그 방을 읽음 처리(`markRoomRead`)하는데, 헤더의 `hasUnreadDm`은 그보다 먼저 실행되는 앱 전역 미들웨어에서 계산돼 있어서 정작 그 페이지 자체에는 여전히 예전(안 읽음) 아이콘이 남아 있었고, 홈 화면 등 **다음 페이지로 이동해야만** 정상 아이콘이 보였음. 방을 읽음 처리한 직후 `res.locals.hasUnreadDm`을 다시 계산해 지금 렌더링하는 바로 그 페이지부터 정상 아이콘이 보이도록 수정(`routes/chat.js`) |
| **버그 수정: `password_changed_at`이 `NOT NULL`로 선언돼 있어 관리자 승격 시 의도된 `NULL` 대입이 실패함** | 관리자 비밀번호 강제 교체 기능(위 "관리자 비밀번호 정책 강화" 항목)을 만들면서, 기존 계정을 관리자로 승격할 때 `password_changed_at`을 일부러 `NULL`로 리셋해 "이 비밀번호는 관리자 정책으로 검증된 적이 없으니 즉시 교체하라"는 신호로 썼는데, `schema.sql`에는 이 컬럼이 실수로 `NOT NULL`로 선언돼 있어 그 `UPDATE`가 `SQLITE_CONSTRAINT_NOTNULL`로 실패했음. 자동화 테스트(관리자 승격 시나리오) 작성 중 발견 — `password_changed_at`을 nullable로 수정(`db/schema.sql`; 기존 DB의 마이그레이션 경로는 애초에 컬럼을 nullable하게 추가하고 있어서 영향 없었음, 새 DB를 스키마부터 만들 때만 문제가 됐던 케이스) |
| **전체 점검 중 발견한 버그 모음** | 기능 추가 없이 프로젝트 전체를 다시 훑어보며 발견한 문제 세 가지: (1) `package.json`의 `npm test` 스크립트가 `node --test test/`(디렉터리 전체 지정)였는데, 이 환경에서는 `node --test`가 디렉터리 인자를 모듈 경로로 잘못 해석해 `Cannot find module '.../test'` 에러로 즉시 실패함(4.4에 있는 "테스트 파일을 하나씩 명시" 방식은 이 문제를 우회한 것일 뿐, `npm test` 자체는 계속 깨져 있었음) — 스크립트를 명시적 파일 목록으로 교체해 실제로 동작하도록 수정. (2) `.gitignore`가 SQLite 롤백 저널 접미사(`*.db-journal`)만 제외하고 있었는데, 이 프로젝트는 `journal_mode = WAL`로 실행되므로(`db/database.js`) 실제로 생성되는 보조 파일은 `*.db-wal`/`*.db-shm`이었음 — 즉 실제 사용자 데이터(비밀번호 해시 포함 행 데이터가 담긴 WAL 파일, 확인 시점 기준 4MB+)가 `git init` 이후 커밋될 뻔한 상태였음. 두 접미사를 `.gitignore`에 추가해 막음. (3) `/mypage`가 표시 이름·기본 배송지 필드를 추가로 다루게 됐는데 6.2(알려진 제한사항)의 설명이 "소개글·비밀번호만 수정 가능"이라고 예전 그대로 남아 있어 수정 |
| **표시 이름을 UNIQUE로 변경 + 형식 제한 완화 + 버그 수정: 마이페이지 저장이 그 자리에서 안 보임** | "닉네임은 중복 외에는 제한 없게 해달라, 보안 문제는 없게"라는 요청 — `users.display_name`에 `UNIQUE` 인덱스를 추가하고(회원가입·마이페이지 저장 양쪽에서 사전 중복 검사로 친절한 오류 처리), 대신 문자 종류 제한(기존: 한글/영문/숫자 2~20자)은 완전히 제거해 1~30자 범위만 남김 — XSS는 출력 시점 이스케이프, SQL Injection은 파라미터 바인딩으로 이미 방어되고 있어 입력 문자 제한과는 무관했음. `db/seed.js`/`db/createAdmin.js`가 표시 이름을 지정하지 않고 여러 계정을 만들던 것도 함께 수정(안 그러면 UNIQUE 제약에 걸려 두 번째 계정부터 실패). 겸사겸사 "저장을 눌러도 그 페이지에서 바로 안 바뀐다"는 지적으로 발견한 버그도 수정 — `req.user`가 이번 요청 시작 시점(=DB 쓰기 전) 값이라 저장 직후 같은 화면을 다시 그려도 새 값이 안 보였던 것을, DB 저장 후 `req.user`(=`res.locals.currentUser`, 같은 객체)를 직접 패치하도록 고쳐 소개글·기본 배송지 등 다른 필드까지 한 번에 해소. 자세한 배경은 3.11 후속 문단 참고 |
| **버그 수정: 닉네임만 바꾸려 해도 비밀번호 확인을 요구함** | "왜 닉네임 바꿀 때 비밀번호를 같이 확인하냐"는 지적으로 발견 — 마이페이지 저장 로직이 "비밀번호를 바꾸려는 의도가 있는가"를 `currentPassword`/`newPassword`/`newPasswordConfirm` 셋 중 **아무거나 하나라도** 채워져 있으면 참으로 판단하고 있었음. `현재 비밀번호` 입력칸은 `autocomplete="current-password"`가 걸려 있어서 브라우저가 페이지를 열자마자 저장된 비밀번호를 자동으로 채워 넣는 경우가 흔한데, 그러면 사용자는 닉네임만 바꾸고 저장을 눌렀을 뿐인데도 서버는 "비밀번호를 바꾸려나 보다"라고 오판해 `bcrypt.compare`를 돌리고, 새 비밀번호 칸은 비어 있으니 형식 검증에서 실패해 전혀 관계없는 비밀번호 오류 메시지를 띄웠음. 실제 의도를 나타내는 신호는 `newPassword`/`newPasswordConfirm`뿐(새 비밀번호를 지정하지 않고 "비밀번호를 바꾸고 싶다"는 있을 수 없으므로)이라고 보고, 판단 조건에서 `currentPassword`를 제외 (`routes/users.js`) |
| 닉네임(표시 이름) 실시간 중복 확인 추가 | "닉네임 바꿀 때 실시간으로 중복 확인도 되게 해달라"는 요청 — `GET /api/display-name-availability?name=...`를 신설(로그인 여부와 무관하게 호출 가능, CSRF 불필요한 단순 조회). 회원가입·마이페이지 양쪽의 표시 이름 입력칸에 타이핑하는 즉시(400ms 디바운스) 이 API를 호출해 "✓ 사용 가능한 이름입니다"/"✗ 이미 사용 중인 이름입니다"를 보여줌(`public/js/displayNameCheck.js`). 로그인한 사용자가 자기 자신의 현재 표시 이름을 그대로 입력 중일 때는 "타인이 이미 쓰는 이름"으로 오인하지 않도록 자기 자신은 검사에서 제외(마이페이지 실제 저장 로직과 동일한 예외 처리). 순수 화면단 UX 보조 기능이며 실제 중복 여부는 저장 시 서버가 다시 검증. 로그인/회원가입용 `authLimiter`(15분 20회)를 그대로 쓰면 타이핑 중 몇 글자만 눌러도 한도가 바닥나므로, 이 엔드포인트 전용으로 더 넉넉한 별도 rate limiter(1분 60회)를 새로 둠 — 구현 중 `existing && req.user && ...`처럼 논리 연산자를 연쇄한 값을 그대로 JSON 응답에 넣었더니 조건이 `undefined`로 단락평가돼 `res.json({ available: undefined })`가 `{}`(빈 객체, `available` 키 자체가 사라짐)로 직렬화되는 버그를 테스트 중 발견 — `!!`로 명시적으로 불리언 변환해 수정 |
| **버그 수정: 저장 버튼을 누르면 화면이 비밀번호 칸으로 튐(=저장이 안 됨)** | "닉네임 바꿀 때 왜 비밀번호를 같이 확인하냐"는 지적을 한 번 고쳤는데도(바로 위 항목) 재발 — 원인을 다시 보니 "비밀번호를 바꾸려는 의도"를 `newPassword`/`newPasswordConfirm`이 비어 있지 않은지로 판단하도록 고쳤어도, 브라우저 비밀번호 관리자가 **새 비밀번호 칸까지** 채워 넣는 경우(추천 비밀번호 자동 채움 등)까지는 막지 못했음 — 그러면 `newPassword`가 비어있지 않으니 다시 "비밀번호 변경"으로 오판되고, 자동으로 채워진 값이 확인란과 안 맞거나 정책을 안 맞으면 전혀 무관한 비밀번호 에러가 뜸. 필드 값 검사로 의도를 추측하는 방식 자체가 자동완성 앞에서는 근본적으로 신뢰할 수 없다고 판단해, **프로필 정보(표시 이름/소개글/기본 배송지)와 비밀번호 변경을 아예 별개의 `<form>`과 별개의 라우트(`POST /mypage` vs `POST /mypage/password`)로 분리**. 두 폼이 애초에 같은 요청으로 묶이지 않으므로 비밀번호 칸에 무엇이 자동으로 채워져 있든 프로필 저장 요청에는 전혀 영향을 줄 수 없음. 자세한 배경은 3.11 후속 문단 참고 |
| "나중에" 버튼을 "거래취소"로 개명 | "결제 후 판매자가 나중에 버튼 누르면 결제 취소 안 되게 해달라"는 요청 — 실제로는 버튼 라벨("나중에")과 동작(결제 취소+적립금 회수+재판매 허용, 3.9 참고)이 서로 안 어울려서 혼란스러웠던 것으로 확인. 동작 자체는 이미 사용자가 직접 정한 대로("나중에 = 재고 있음 = 취소")라 유지하고, 라벨만 실제로 하는 일을 그대로 드러내는 "거래취소"로 변경(`views/products/detail.ejs`) — 클릭 시 뜨는 확인창 문구("결제를 취소하고... 적립된 금액은 잔액에서 회수됩니다")는 이미 정확했어서 그대로 둠 |

### 3.6 아이디/비밀번호 찾기를 안전하게 만든 방법

비밀번호는 bcrypt 해시로만 저장돼 있어 원문을 복호화해 알려줄 방법이 없으므로(2.5, 3.3
참고), "비밀번호 찾기"는 임시 비밀번호를 새로 발급하는 방식으로 구현했습니다. "아이디
찾기"는 회원가입 때 받은 이름+생년월일로 본인 확인을 한 뒤 아이디를 알려주는 방식입니다.
둘 다 계정 존재 여부를 캐낼 수 있는 통로가 되기 쉬워서, 로그인 실패 메시지에 이미 적용한
것과 같은 원칙을 그대로 확장했습니다.

- **아이디 찾기 — 이름+생년월일이 겹치는 경우를 오답 처리**: 같은 이름은 흔하지만
  이름+생년월일이 정확히 같은 사람이 두 명 이상 가입해 있으면(특히 데모 계정처럼 랜덤
  배정된 값끼리 우연히 겹칠 수 있음) 둘 중 아무 계정이나 알려주지 않고 "일치하는 계정을
  찾을 수 없습니다"로 처리합니다 (`routes/auth.js`, `SELECT ... WHERE name = ? AND
  birth_date = ?`가 정확히 1건일 때만 아이디 노출).
- **비밀번호 찾기 — 아이디/이메일 불일치는 항상 같은 문구**: 아이디가 없는 경우, 아이디는
  있지만 이메일이 다른 경우, 계정에 이메일이 아예 없는 경우(3.6 아래 문단 참고) 모두 "입력하신
  정보와 일치하는 계정이 없습니다"라는 동일한 메시지와 동일한 처리 경로를 타서, 응답 차이로
  "이 아이디는 존재한다"/"이 이메일은 등록 안 됐다" 같은 정보가 새어나가지 않습니다 —
  `routes/auth.js`의 로그인 실패 처리와 같은 설계입니다.
- **비밀번호 재설정은 항상 무작위로 새로 발급, 기존 비밀번호는 절대 복호화하지 않음**:
  `crypto.randomBytes`로 만든 임시 비밀번호를 즉시 bcrypt로 해시해 `password_hash`를
  덮어씁니다. 이 임시 비밀번호는 기존 비밀번호 정책(`isValidPassword`)을 그대로 만족하는
  문자 집합에서만 뽑으므로, 로그인 시점의 검증 규칙과 항상 호환됩니다.
- **회원가입/찾기 라우트 전부 동일한 rate limiter 적용**: `/register`, `/login`과 같은
  `authLimiter`(IP당 15분에 기본 20회)를 `/find-id`, `/find-password`에도 그대로 적용해,
  이름+생년월일 조합을 무차별 대입해 아이디를 캐내려는 시도나 반복적인 비밀번호 재설정
  요청(사실상 타인 계정 로그아웃 유발용 스팸)을 제한합니다.
- **이메일은 있는 사람만 비밀번호 찾기 사용 가능, 없다고 오류가 나지는 않음**: 이 기능이
  생기기 전에 가입한 계정은 `email` 컬럼이 `NULL`입니다. `/find-password`는 `user.email`이
  없으면(즉 `NULL`이면) 무조건 위와 같은 일치 없음 메시지로 처리하므로 별도 예외 분기 없이
  안전하게 실패합니다 — 그 계정은 마이페이지 등에서 이메일을 등록해야 비로소 이 기능을 쓸 수
  있습니다(현재는 이메일 등록 UI가 마이페이지에 없어 6.2에 남겨둔 제한사항입니다).
- **이메일 발송은 서버 간 SMTP 호출로만, 실패해도 크래시하지 않음**: `utils/mailer.js`가
  `SMTP_HOST`/`SMTP_USER`/`SMTP_PASS`가 모두 설정된 경우에만 실제 발송을 시도하고, 그렇지
  않으면 토스페이먼츠 키 미설정 때와 동일한 패턴으로 `{ sent: false }`를 반환합니다. 라우트는
  이 값을 보고 "개발 모드" 안내 + 화면에 임시 비밀번호 표시로 대체합니다.

### 3.7 "결제 완료 = 판매완료"를 자동으로 묶지 않은 이유

최초 구현에서는 Toss 결제가 confirm되는 순간 `products.sold_at`도 함께 채워서 상품이 곧바로
"판매완료"로 표시됐습니다. "계좌에 돈이 들어왔다고 왜 곧장 판매완료가 뜨냐"는 지적을 받고
다시 보니, 이건 결제(돈 문제)와 거래 완료 처리(물건을 실제로 건네줬는지, 게시글을 내릴지)를
서버가 임의로 동일시한 것이었습니다. 실제 중고거래에서는 결제가 됐다고 바로 물건을 건넨 게
아닐 수 있고(직거래 약속 전, 택배 발송 전 등), 판매자 입장에서 게시글이 자기도 모르는 사이에
사라지는 것도 바람직하지 않습니다. 그래서 두 단계로 분리했습니다:

- **결제 확정(자동, 되돌릴 수 없음)**: `POST /payments/success`가 Toss confirm에 성공하면
  `payments.status`를 `paid`로 바꾸고 판매자 잔액을 적립하는 것까지는 그대로 즉시·자동으로
  일어납니다. 이건 실제 돈이 움직인 사실이라 미룰 이유가 없습니다.
- **판매완료 처리(수동, 판매자 결정)**: 상품을 "판매완료"로 표시하고 게시글을 삭제할지는
  더 이상 결제 트랜잭션에 포함되지 않습니다. 대신 판매자에게 알림이 가고(`"OO" 상품이
  결제되어 N원이 적립되었습니다. 판매완료 처리하고 게시글을 삭제하시겠습니까?`), 그 상품
  페이지에서 판매자가 직접 "예, 판매완료 처리"를 눌러야 `sold_at`과 `deleted_at`이 함께
  채워집니다(`POST /products/:id/confirm-sale`, 소유자만 가능).
- **확인 대기 중에도 이중 판매는 막음**: 결제는 됐지만 아직 판매자가 확인 전인 상품을 다른
  사람이 또 결제해버리면 한 물건을 두 번 파는 셈이 됩니다. `POST /products/:id/buy`가
  `sold_at` 여부뿐 아니라 "이 상품에 이미 `paid` 상태 결제가 있는지"도 함께 확인해서 그
  동안의 재구매를 차단합니다(`getPendingPaidPayment`).

이 방식의 트레이드오프도 명시해둡니다: 판매자가 확인을 미루면 그 상품은 "결제는 됐지만 아직
목록에 남아 있는" 상태로 계속 보일 수 있습니다(단, 재구매는 막혀 있음). 알림과 상품 페이지
배너로 확인을 유도하지만, 강제로 자동 확정시키지는 않습니다 — 이건 의도된 설계이지 버그가
아닙니다.

### 3.8 배송 정보를 "주문의 스냅샷"과 "회원의 기본값"으로 분리한 이유

"결제 전에 이름/주소/전화번호와 판매자에게 전달할 요청사항을 입력받고, 기본 배송지를
저장해 다음에도 재사용할 수 있게 해달라"는 요청을 구현하면서, 배송 정보를 **딱 한 곳에만**
저장하지 않고 의도적으로 두 곳에 나눠 저장했습니다.

- **`users.default_recipient_name` / `default_address` / `default_address_detail` /
  `default_phone`** — 회원이 "기본 배송지로 저장" 체크박스를 켰을 때만 갱신되는, 그 시점
  기준 최신 배송지입니다. 마이페이지에서 직접 조회·수정·삭제(빈 값으로 저장하면 삭제)할
  수도 있습니다. 다음 구매 때 배송 정보 입력 폼(`GET /products/:id/buy`)을 여는 순간 이
  값으로 자동 채워집니다. `default_address`(우편번호 검색으로 채우는 도로명주소)와
  `default_address_detail`(동/호수 등 직접 입력하는 상세 주소)은 처음부터 별개 컬럼입니다
  — 한 문자열로 합쳐 저장했다가 나중에 다시 나누는 방식은 구분자가 애매해 신뢰할 수 없고,
  주소만 재검색해도 상세 주소가 함께 지워지는 문제가 생기기 때문입니다.
- **`payments.recipient_name` / `shipping_address` / `shipping_address_detail` / `phone` /
  `buyer_message`** — 각 주문을 만들 때(`POST /products/:id/buy`) 그 순간 입력한 값을
  그대로 복사해 저장하는 **스냅샷**입니다. 이후 회원이 기본 배송지를 수정하거나 삭제해도
  이미 만들어진 과거 주문의 배송지 기록은 절대 바뀌지 않습니다.

두 번째 지점이 핵심입니다. 만약 주문이 "회원의 현재 기본 배송지"를 실시간으로 참조하는
방식이었다면, 판매자가 배송 준비를 하는 도중에 구매자가 마이페이지에서 주소를 바꿔버리면
판매자가 보는 배송지 정보가 조용히 달라지는 문제가 생깁니다 — `payments.product_name`이
`products.name`을 그대로 참조하지 않고 주문 시점 값을 복사해두는 것(3.7 이전부터의 기존
설계)과 같은 원칙입니다. 실제 배송 흐름에서는 "이 주문을 어디로 보냈는가"라는 과거 사실이
훨씬 중요하므로, 기본값(가변)과 주문 기록(불변 스냅샷)을 분리했습니다.

검증은 체크아웃 폼과 마이페이지 양쪽에서 동일한 규칙을 서버가 다시 적용합니다
(`isValidRecipientName`/`isValidAddress`/`isValidAddressDetail`/`isValidPhone`/
`isValidBuyerMessage`, `utils/validators.js`) — 마이페이지의 기본 배송지는 필드를 모두
비워두는 것도 허용되지만(저장된 기본값을 지우는 용도), 값을 채웠다면 체크아웃 폼과 같은
형식 검증을 통과해야 합니다(상세 주소는 원래부터 선택 입력이라 항상 빈 값이 허용됨).
"구매 가능 여부"(차단/품절/거래중/본인 상품 등)를 확인하는 로직은 배송 정보 검증보다
먼저 실행되도록 순서를 고정해서(`getBuyBlockReason`), 이미 거래중인 상품에 배송 정보만
바꿔가며 재시도해도 우회할 수 없습니다.

### 3.9 "나중에" 버튼이 실제로 판매를 취소하도록 만든 이유

3.7에서 "판매완료 처리하고 게시글을 삭제하시겠습니까?" 배너에 "나중에" 버튼을 만들 때는
단순히 같은 상품 페이지로 돌아가는 링크였습니다. 사용자가 "나중에를 눌렀는데 왜 아무
반응이 없냐"고 지적했는데, 실제로 그랬습니다 — 그 버튼은 어떤 상태도 바꾸지 않았기 때문에
페이지를 새로고침해도 배너가 똑같이 다시 떴습니다. 어떤 의미로 "나중에"를 써야 하는지
사용자에게 직접 확인한 결과, "나중에를 눌렀다는 건 재고가 남아있다는 뜻이니 모든 화면에서
거래중 표시가 사라지고 재구매도 가능해야 한다"는 답을 받아, "나중에"를 단순 링크가 아니라
**판매 취소**(`POST /products/:id/decline-sale`) 액션으로 다시 구현했습니다.

여기서 중요한 함정은 돈 문제입니다. 결제가 confirm된 순간 판매자 잔액에는 이미 금액이
적립되어 있습니다(3.7 참고). "재고가 남았다"고 되돌리면서 이 적립분을 그대로 두면, 판매자가
같은 물건을 다른 사람에게 또 팔았을 때 한 물건에 대해 두 번 돈을 받는 셈이 됩니다. 그래서
`decline-sale`은 다음을 하나의 트랜잭션으로 처리합니다:

- **적립금 회수**: `users.balance`에서 그 주문 금액만큼 다시 차감합니다. 이 앱에는 잔액을
  깎는 다른 기능이 전혀 없어서(잔액은 오직 결제 확정으로만 증가) 이 시점의 잔액은 항상 이
  금액 이상이라는 게 보장되지만, 혹시를 대비해 `users.balance`에 걸려 있는 기존
  `CHECK (balance >= 0)` 제약이 마지막 안전판 역할을 합니다.
- **주문 상태를 `'cancelled'`로 변경**: `payments.status`에 `pending`/`paid`/`failed` 세 값만
  있던 것에 네 번째 값을 추가했습니다. "거래중" 판정(`EXISTS(... WHERE status = 'paid')`,
  3.5 참고)과 이중 구매 방지(`getPendingPaidPayment`)는 둘 다 `status = 'paid'`만 찾기
  때문에, 상태를 `cancelled`로 바꾸는 것만으로 두 가지가 동시에 자동으로 풀립니다 —
  거래중 배지를 지우는 코드와 재구매를 허용하는 코드를 따로 작성할 필요가 없었습니다.
- **결제 성공 콜백의 재생 공격 차단**: `GET /payments/success`는 원래 `status === 'paid'`인
  주문만 "이미 처리됨"으로 취급하고, 그 외에는 다시 Toss confirm을 시도했습니다. `cancelled`
  상태가 생기면서, 판매자가 취소한 주문의 성공 URL을 구매자가 나중에 다시 열람(뒤로가기 등)하면
  Toss confirm이 다시 불려 잔액이 또 적립되는 구멍이 생깁니다. `status !== 'pending'`이면
  전부 재처리를 거부하도록 조건을 바꿔 이 구멍을 막았습니다(부수적으로 원래도 있었던
  `failed` 상태의 재생 가능성도 함께 막힘).
- **구매자에게 취소 알림**: 판매자가 결제를 취소했다는 사실과 적립금이 회수됐다는 사실을
  구매자에게도 알림으로 보냅니다(`createNotification` + 기존 알림 시스템, 3.5 참고). 이
  프로젝트는 Toss 테스트 키로만 동작하고 실제 환불 연동은 범위 밖이라, "적립금 회수"가 이
  앱이 표현할 수 있는 가장 정확한 사실이며 실제 카드/계좌 환불은 별도 안내가 필요하다는 점을
  6.2(알려진 제한사항)에 남겨둡니다.

**`CHECK` 제약을 넓히는 SQLite 특유의 문제**: `payments.status`의 `CHECK (status IN
(...))`는 테이블을 처음 만들 때 고정되고, SQLite는 `ALTER TABLE ... ALTER CONSTRAINT`를
지원하지 않습니다. 이미 운영 중인(=이미 `payments` 테이블이 만들어진) 데이터베이스에
`'cancelled'`를 허용하려면 컬럼을 추가하는 것과는 다른 방법이 필요합니다. `db/database.js`는
`sqlite_master`에서 현재 테이블 정의 SQL 문자열을 읽어 `'cancelled'`가 없으면: 기존
테이블을 임시 이름으로 `RENAME`, `schema.sql`의 `CREATE TABLE IF NOT EXISTS`를 다시 실행해
새 제약을 가진 빈 테이블 생성, 기존 행을 `id`까지 그대로 보존하며 복사(그래야
`reviews.payment_id` 외래키가 계속 유효), 임시 테이블 삭제 — 순서로 처리합니다. 이 과정
동안만 `PRAGMA foreign_keys = OFF`로 잠시 꺼서, 테이블이 없는 찰나의 순간에 외래키 검사가
걸리지 않게 했습니다.

이 과정에서 실제로 한 번 사고를 냈습니다: SQLite 3.25+ 는 `RENAME TO`를 실행하면 그 테이블을
참조하는 *다른* 테이블의 외래키 정의까지 자동으로 새 이름을 따라가도록 고쳐씁니다.
`payments`를 `payments_old_pre_cancelled`로 이름을 바꾸는 순간 `reviews.payment_id`의
`REFERENCES payments(id)`가 조용히 `REFERENCES payments_old_pre_cancelled(id)`로
바뀌었고, 마지막에 그 임시 테이블을 지우자 `reviews`는 존재하지 않는 테이블을 가리키는
외래키만 남아 이후 모든 후기 작성이 깨지는 상태가 됐습니다. `PRAGMA legacy_alter_table = ON`으로
이 자동 재작성을 끈 뒤(이름 변경 전에 켜고, 정리 끝나면 다시 끔) 문제를 해결했고, 실제 개발
DB(`data/shop.db`)에서 손상된 `reviews`(당시 0행이라 데이터 손실 없이 재생성)를 복구했습니다.
재발 방지를 위해 예전 스키마를 흉내 낸 임시 DB(사용자 2명, 결제 1건, 그 결제에 대한 후기
1건)에 마이그레이션 전체를 재현해, 이후 실제로 `reviews` 외래키가 `payments`를 올바르게
가리키고 새 후기도 정상적으로 작성되는지 확인했습니다.

### 3.10 채팅 알림 아이콘이 "라이브 이벤트만" 믿다가 실패한 이유

헤더의 채팅 아이콘(💬)이 DM을 받으면 강조 아이콘으로 바뀌는 기능은 원래 순수하게
실시간이었습니다 — 브라우저가 Socket.IO로 `chat:new` 이벤트를 직접 받아야만
(`public/js/chatAlert.js`) 아이콘을 바꿨고, 그 상태를 그 탭이 열려 있는 동안만
`sessionStorage`에 기억했습니다. 사용자가 "다른 사람이 채팅을 보내도 아이콘이 안 바뀐다"고
보고했는데, 서버가 `chat:new`를 올바른 상대방에게 실제로 쏘고 있는지 소켓 연결을 직접 만들어
확인해봐도 문제가 없었습니다 — 그런데도 실제 브라우저 두 개로 테스트하면 재현됐습니다.

원인은 아키텍처 자체에 있었습니다. 알림(🔔)은 `notifications` 테이블에 `is_read`가 있어서
페이지를 새로 열 때마다 서버가 "안 읽은 알림이 있는가"를 DB에서 다시 계산합니다(실시간 푸시는
그 위에 얹은 보조 수단일 뿐, 놓쳐도 다음 페이지 로드가 항상 정답을 보여줌). 반면 채팅 아이콘은
그런 서버 계산이 아예 없었고, **오직 그 순간에 딱 그 탭이 소켓에 연결되어 이벤트를 받는
경우에만** 작동했습니다. 메시지가 온 시점과 그 아이콘을 확인하는 시점 사이에 새로고침,
페이지 이동, 재연결 등 무엇이든 끼면(실제 사용 패턴에서는 거의 항상 그렇습니다) 그 라이브
이벤트를 영영 놓치고, 되돌릴 방법이 없었습니다. 즉 "버그"라기보다는 애초에 알림 기능과
다른 신뢰성 등급으로 설계돼 있었던 것입니다.

고쳐야 할 것은 라이브 이벤트가 아니라 **지속적인 "읽음" 상태**였습니다:

- **`chat_reads` 테이블 신설** (`user_id`, `room`, `last_read_message_id`) — 사용자가
  `GET /chat/dm/:publicId`로 특정 DM 방을 열 때마다 그 방의 최신 메시지 id까지 읽음 처리
  (`utils/chatReads.js`의 `markRoomRead`).
- **홈 화면을 포함한 모든 페이지 렌더링 시 서버가 직접 재계산**: `app.js`의 전역 미들웨어가
  `unreadNotifications`와 같은 자리에서 `hasUnreadDm(req.user.id)`도 계산해 `res.locals`에
  담고, `header.ejs`는 이 값으로 `chat.png`/`chat-alert.png`를 고릅니다 — 알림 벨과 완전히
  같은 패턴입니다. 이제 소켓 연결이 한 번도 없었어도, 브라우저를 새로 열어도 항상 정확합니다.
- **실시간 이벤트는 보조 수단으로 격하**: `chatAlert.js`는 이제 `sessionStorage` 없이, 지금
  열려 있는 탭에 한해 `chat:new`가 오면 즉시 아이콘만 바꿔주는 "빠른 업데이트" 역할만 합니다.
  놓쳐도 다음 페이지 로드가 항상 올바르게 복구하므로 더 이상 유일한 진실의 원천이 아닙니다.

이 문제는 자동화 테스트로 재현할 수 없던 종류의 버그였습니다(라이브 소켓 이벤트만 직접
확인하는 테스트는 실제로 통과했으므로) — 그래서 고친 뒤에는 일부러 **소켓 연결을 전혀 만들지
않고 순수 HTTP 페이지 로드만으로** 안 읽은 DM 아이콘이 뜨는지 확인하는 회귀 테스트를
추가했습니다(4.4 참고, "라이브 이벤트를 놓친 상황"을 그대로 재현).

### 3.11 아이디 대신 "표시 이름"을 보여주기로 한 이유

"사람이 아이디로 보이는 게 아니라 각자 이름을 정해서 그 이름으로 보이게, 아이디는 로그인
정보 중 하나니까 보안을 위해서"라는 요청이었습니다. 감사해보니 실제로 `users.username`
(로그인 아이디)이 채팅 상대 목록, 채팅 메시지 발신자, 상품 판매자명, 거래 내역의 상대방명,
후기 작성자명, 공개 프로필 페이지 제목, 찜 알림 문구, 헤더의 "마이페이지 (...)"까지 앱 거의
모든 곳에 그대로 노출되고 있었습니다.

- **`display_name`은 `username`과 별개 컬럼** — 최초 구현 시점에는 UNIQUE 제약을 걸지
  않았습니다(닉네임 중복은 흔한 일이라는 판단). 이후 "닉네임은 중복 외에는 제한 없게
  해달라"는 요청을 받아 정반대로 **UNIQUE로 확정**했고, 대신 형식 제한(길이·문자 종류)은
  최대한 풀었습니다 — 아래 별도 문단 참고.
- **회원가입 때 필수, 마이페이지에서 언제든 수정 가능**: `isValidDisplayName`은 현재
  1~30자(공백만으로는 안 됨)만 요구하고 문자 종류 제한은 없습니다. 기존 계정(가입 당시 이
  컬럼이 없었던 계정)은 서버 재시작 시 일단 자신의 아이디값을 표시 이름으로 백필해 갑자기
  이름이 비어 보이지 않게 하고, 원하면 마이페이지에서 바로 바꿀 수 있습니다.
- **관리자 화면과 계정 소유자 본인에게는 그대로 실제 아이디를 보여줌**: `/admin/users`,
  `/admin/reports`, `/admin/payments`(관리자 전용) 같은 모더레이션 화면은 실제 계정을
  특정해야 하므로 `username`을 그대로 유지했습니다. 로그인/회원가입 폼의 아이디 입력칸과
  마이페이지의 "아이디: ..." 표시도 마찬가지로 손대지 않았습니다 — 본인 계정 정보를
  본인에게 보여주는 것은 애초에 이 기능이 막으려던 문제(제3자에게 아이디가 노출되는 것)와
  무관합니다.
- **채팅의 "내가 보낸 메시지인지" 판정을 문자열 비교에서 id 비교로 전환**: 기존에는
  `sender_name === 내_아이디` 문자열 비교로 말풍선을 좌/우로 나눴는데, `sender_name`이
  이제 표시 이름이 되면서 (당시엔) 동명이인이 있으면 상대방이 보낸 메시지를 내가 보낸
  것처럼 잘못 표시할 위험이 있었습니다. 판정 기준을 `sender_id`(항상 소켓 메시지 페이로드에
  포함돼 있던 숫자 id) 비교로 바꿔 애초에 이 문제가 발생할 수 없도록 했습니다
  (`public/js/chat.js`, `views/chat/global.ejs`, `views/chat/dm.ejs`). 아래처럼 표시
  이름이 나중에 UNIQUE로 바뀌면서 이 위험 자체는 사라졌지만, id 비교가 문자열 비교보다
  원래 더 견고한 방식이라 되돌리지 않고 그대로 유지했습니다.

**후속 변경 — 표시 이름을 다시 UNIQUE로 바꾸고, 대신 형식 제한을 풂**: "닉네임은 중복 외에는
제한 없게 해달라, 대신 보안 문제는 없게 해달라"는 요청을 받았습니다. 정확히 위에서 내린
결정과 반대 방향이라 다시 뒤집었습니다:

- `users.display_name`에 `UNIQUE` 인덱스를 추가(기존 DB는 `email`/`public_id` 때와 같은
  패턴으로 컬럼은 그대로 두고 `CREATE UNIQUE INDEX`만 별도 추가, `db/database.js`).
  회원가입(`routes/auth.js`)과 마이페이지 저장(`routes/users.js`) 양쪽에서 미리 중복 여부를
  조회해 "이미 사용 중인 표시 이름입니다"라는 친절한 오류로 막고, DB의 `UNIQUE` 제약은
  경쟁 조건(동시에 같은 이름으로 가입/변경 시도)에 대비한 최종 안전판입니다. 마이페이지
  저장 시에는 **자기 자신은 제외**하고 검사합니다(`WHERE display_name = ? AND id != ?`) —
  안 그러면 자기 이름을 그대로 다시 저장하기만 해도 "이미 사용 중"으로 잘못 거부됩니다.
- `db/seed.js`, `db/createAdmin.js`는 각각 여러 계정을 만들면서 `display_name`을 지정하지
  않고 있었는데, `UNIQUE` 제약이 걸리면 (모두 빈 문자열 기본값을 쓰려다) 두 번째 계정부터
  충돌해서 실패하게 됩니다 — 두 스크립트 모두 아이디를 표시 이름으로도 같이 넣도록 수정(기존
  계정 백필과 동일한 기본값 정책).
- **문자 종류/길이 제한은 "보안과 무관"하다는 게 확인되면 걷어냄**: 원래 `isValidDisplayName`은
  한글/영문/숫자 2~20자만 허용했는데, 이 제한은 XSS/SQL Injection 방어와 아무 상관이 없습니다
  — 화면에 출력할 땐 항상 EJS `<%= %>`로 이스케이프하고(입력 시점에 어떤 문자를 허용하든
  무관), DB에 쓸 땐 항상 파라미터 바인딩을 쓰기 때문입니다(입력 시점 필터링이 SQL Injection
  방어 수단이었던 적이 없음). 그래서 문자 종류 제한을 완전히 없애고, 1~30자라는 순수한
  길이 범위만 남겼습니다(빈 문자열 방지 + 레이아웃이 깨질 정도로 긴 입력 방지, 이것도
  보안이 아니라 UX 목적).
- **버그 수정: 마이페이지에서 저장 버튼을 눌러도 그 자리에서 안 바뀌어 보임**: 이 기능을
  구현하며 사용자가 발견 — 마이페이지 POST 핸들러가 DB에 새 값을 쓴 뒤 같은 `mypage` 화면을
  다시 렌더링하는데, 그 렌더링에 쓰이는 `currentUser`(=`res.locals.currentUser`)는 이번
  요청이 시작될 때(=DB에 쓰기 전) `middleware/auth.js`의 `loadCurrentUser`가 이미 채워둔
  값이라 방금 저장한 값을 반영하지 못했습니다(다음 페이지로 이동해야만 갱신된 값이 보임 —
  3.10의 채팅 아이콘 버그와 같은 뿌리의 문제). `loadCurrentUser`가 `req.user`와
  `res.locals.currentUser`를 같은 객체로 채워둔다는 점을 이용해, DB 저장 직후
  `Object.assign(req.user, {...})`로 그 객체를 직접 갱신한 뒤 렌더링하도록 수정
  (`routes/users.js`) — 소개글·기본 배송지 등 마이페이지의 다른 필드들도 같은 문제를
  겪고 있었어서 한 번에 함께 고쳤습니다.

**한 번 더 후속 — 결국 폼 자체를 분리**: `currentPassword`만 제외하면 될 줄 알았는데("닉네임
바꿀 때 왜 비밀번호를 확인하냐" 참고), 브라우저 비밀번호 관리자가 `newPassword`/
`newPasswordConfirm` 칸까지 자동으로 채워 넣는 경우까지는 그 수정으로 막지 못했습니다.
"제출된 필드 값을 보고 사용자 의도를 추측"하는 방식 자체가, 자동완성이 그 필드에 어떤 값을
넣을지 서버는 전혀 통제할 수 없다는 점에서 근본적으로 신뢰할 수 없는 접근이었습니다. 그래서
필드 값을 더 정교하게 검사하는 대신, **프로필 정보(표시 이름/소개글/기본 배송지)와 비밀번호
변경을 처음부터 별개의 `<form>`·별개의 라우트(`POST /mypage`, `POST /mypage/password`)로
분리**했습니다 — 두 요청이 애초에 하나로 묶이지 않으므로, 비밀번호 칸에 자동완성이 무엇을
채워 넣든 프로필 저장 쪽 요청 본문에는 아예 나타나지도 않습니다.

---

## 4. 체크리스트 및 테스팅

### 4.1 기능 요구사항 체크리스트

- [x] 로그인 페이지
- [x] 회원가입 페이지 (아이디 중복 방지)
- [x] 사용자 프로필 조회
- [x] 마이페이지 (소개글/비밀번호 수정)
- [x] 유저 정보 DB 관리
- [x] 상품 등록 페이지
- [x] 내 상품 확인/관리 (수정/삭제)
- [x] 상품 상세: 이름/가격/사진
- [x] 상품은 누구나(로그인 사용자) 조회 가능
- [x] 상품 정보 DB 관리
- [x] 목록에는 이름만, 클릭 시 상세 페이지
- [x] 전체 채팅
- [x] 1:1 채팅
- [x] 상품/사용자 신고 (사유 필수)
- [x] 임계치 초과 시 상품 자동 차단
- [x] 임계치 초과 시 사용자 자동 휴면 전환
- [x] 유저 간 송금 (구매자 결제 → 판매자 잔액 적립 구조, 1.7 참고)
- [x] 상품 검색 (`/?q=`)
- [x] 관리자가 플랫폼의 모든 요소를 관리 (신고·회원·상품 휴지통·거래·활동 로그 5개 탭)

스펙에는 없었지만 사용해보면서 추가로 반영한 항목: 홈 화면 상품 카드 썸네일, 채팅
메시지 좌/우 정렬(내 메시지/상대 메시지 구분), 채팅-상품 연동 태그, 데모용 시드
데이터, **관리자 계정 및 관리 화면**(신고 관리·회원 관리·상품 휴지통·거래 내역·활동
로그 5개 탭, 사용자 정지 3일/7일/30일/180일/영구·정지 해제, 상품 소프트 삭제·복구·
영구삭제, 영구 정지/영구 삭제는 관리자 비밀번호 재확인 필요, 관리자 세션 2시간 단축),
**찜(위시리스트) 기능**, **결제 완료 판매자 알림**(실시간 토스트 + 인앱 알림 목록),
**파비콘/모바일 홈 화면 아이콘**, **상품 사진 여러 장 업로드**(대표 사진 지정), **택배
거래/배송비 옵션 표시**, **판매자 후기·별점 기능**(실제 구매 건에만 작성 가능), **아이디/
비밀번호 찾기**(이름+생년월일 본인확인 / 이메일로 임시 비밀번호 발급, SMTP 미설정 시 개발
모드), **프로필/채팅 URL 불투명화**(순차 ID 대신 무작위 `public_id`), **관리자 비밀번호
강화**(14자 이상 + 4종류 문자 조합 필수, 14일마다 강제 교체). 자세한 배경은 3.5, 3.6 참고.

### 4.2 보안 체크리스트 (제공된 점검표 기준 감사)

아래는 전달받은 보안 점검표의 21개 항목을 실제 코드와 하나씩 대조한 결과입니다.
✅ = 구현 확인, 🟡 = 부분 구현(제한사항 있음), ❌ = 미구현.

#### A. 회원가입 및 프로필 관리

| 체크리스트 항목 | 상태 | 확인 내용 |
|---|---|---|
| 서버측 입력 검증 | ✅ | `utils/validators.js`의 `isValidUsername`(영문/숫자/밑줄만 허용, 영문+숫자 각 1자 이상 필수, 8~20자), `isValidPassword`(영문/숫자/특수문자 `!@#$%^&*_+=?-`만 허용, 영문+숫자 각 1자 이상 필수, 10~100자)를 `routes/auth.js`가 서버측으로 강제(클라이언트 `pattern`/`minlength`는 보조 수단일 뿐 신뢰하지 않음). 둘 다 "허용 문자 집합"과 "필수 조합"을 정규식 lookahead로 분리해 검증하고, 모든 출력은 EJS `<%= %>` 자동 이스케이프를 거치므로 별도 필터링 없이도 XSS 삽입 경로가 없음 |
| CSRF 보호 | ✅ | `middleware/csrf.js` — 세션 기반 synchronizer token. 회원가입/로그인/프로필수정/로그아웃 등 모든 상태 변경 폼에 `_csrf` hidden input 적용. `X-CSRF-Token` 헤더 방식도 지원 |
| 비밀번호 보안 | ✅ | bcrypt cost factor 12 (`routes/auth.js`, `routes/users.js`). bcrypt는 해시마다 고유 salt를 자동 생성하므로 평문 저장이나 salt 재사용이 없음. Argon2 대신 bcrypt를 선택했지만 목적(평문 저장 방지, 강력한 해시)은 동일하게 충족. 정책 자체도 영문 1자 이상 + 숫자 1자 이상을 실제로 강제(허용 문자 집합만 검사하던 버그 수정, 3.5 참고), 10~100자 |
| 세션 쿠키 설정 | 🟡 | `app.js`: `httpOnly: true`는 항상 적용됨. `secure` 플래그는 `NODE_ENV=production`일 때만 켜지도록 조건화(`config.isProduction`) — **HTTPS 리버스 프록시 뒤에서 `NODE_ENV=production`으로 실행해야 실제로 Secure 쿠키가 나감.** 로컬 HTTP 개발 환경에서는 의도적으로 꺼져 있음 (6.1 배포 체크리스트에 명시) |
| 세션 만료 및 재인증 | 🟡 | 세션은 로그인 시점부터 절대 만료 — 일반 계정 24시간, **관리자 계정은 2시간**(`routes/auth.js`)으로 더 짧게 설정. 활동에 따라 갱신되는 슬라이딩 방식은 아님. "민감 작업 재인증"은 비밀번호 변경(`routes/users.js`) 외에, 관리자의 **영구 정지/영구 삭제**처럼 되돌릴 수 없는 작업에도 비밀번호 재확인을 요구(`routes/admin.js`)하도록 확장함 |
| 실패 로그인 방어 | ✅ | `express-rate-limit`으로 `/login`, `/register`에 IP당 15분에 기본 20회 제한(`routes/auth.js`, `AUTH_RATE_LIMIT_MAX`로 조정 가능). 계정별 실패 카운터 잠금이 아니라 IP 기준 지연(rate limiting) 방식으로 구현 |
| 오류 메시지 | ✅ | `app.js` 전역 에러 핸들러는 `console.error`로 서버 로그에만 스택을 남기고, 클라이언트에는 `error.ejs`로 "서버 내부 오류가 발생했습니다"만 노출. 404도 동일하게 일반화된 메시지만 반환 |

#### B. 상품 등록 및 관리

| 체크리스트 항목 | 상태 | 확인 내용 |
|---|---|---|
| 폼 입력 검증 | ✅ | `utils/validators.js`의 `isValidProductName`(1~100자), `isValidPrice`(0 이상 정수, 1억 이하), `isValidDescription`(2000자 이하), `isValidDeliveryOption`(택배 거래 여부·배송비 포함 여부 조합 검증)을 `routes/products.js` 등록/수정에서 서버측 강제. 가격은 `Number.isInteger` + 범위 검증까지 포함. 이미지 업로드도 `middleware/upload.js`가 MIME 화이트리스트(jpeg/png/webp/gif)·개당 5MB·상품당 최대 12장을 서버측으로 강제(클라이언트가 더 많이 보내면 멀티파트 파싱 단계에서 거부) |
| XSS 방어 | ✅ | 상품명/설명/가격 등 모든 사용자 입력은 EJS `<%= %>`로만 출력. `<%- %>`(비이스케이프)는 파셜 include와, 서버가 생성한 이미지 id·파일명(`utils/productImages.js`)을 담은 JSON 직렬화(`views/partials/imageUploader.ejs`)에만 사용 — 둘 다 사용자가 직접 입력한 문자열이 아니라 서버가 만든 값이라 삽입 경로 없음 (전체 템플릿에서 `<%-` 사용처를 검색해 사용자 입력이 섞이지 않는지 확인) |
| 인증된 사용자만 등록 | ✅ | `requireLogin` 미들웨어가 상품 등록/수정/삭제 라우트 전체에 적용 (`routes/products.js`) |
| 소유자 확인 | ✅ | 수정/삭제 전 `product.seller_id === req.user.id`를 서버에서 직접 비교, 불일치 시 403 (`routes/products.js`, 자동화 테스트로 타인 수정/삭제 시도가 403인지 검증). 이미지 삭제/재정렬(`imageOrder` 토큰)도 각 이미지가 해당 상품 소유인지 서버가 재확인 후 처리 |
| 데이터 무결성 | ✅ | DB 스키마 레벨(`price >= 0` CHECK, `NOT NULL`, `status` CHECK, `parcel_delivery`/`shipping_fee_included` CHECK(0,1), FK `ON DELETE CASCADE`)과 애플리케이션 레벨(위 폼 입력 검증) 이중으로 검증. 상품 이미지는 별도 `product_images` 테이블(FK `ON DELETE CASCADE`)에 순서(`position`)와 함께 저장되고, `products.image_path`는 대표 사진 경로로 서버가 매번 동기화 |

#### C. 실시간 채팅 및 메시징

| 체크리스트 항목 | 상태 | 확인 내용 |
|---|---|---|
| 메시지 내용 검증 | ✅ | `isValidMessage`(1~1000자, 공백만인 메시지 거부)를 `sockets/chat.js`가 저장 전 서버측으로 검증. XSS는 서버 렌더링 시 EJS 이스케이프, 클라이언트 실시간 렌더링 시 `textContent`/`createTextNode`만 사용(`public/js/chat.js`)해 이중으로 차단 |
| 사용자 인증 | ✅ | Socket.IO 연결 시 Express 세션 미들웨어를 그대로 재사용해 `req.session.userId`를 확인하고, DB에서 `status='active'`인 사용자인지 재조회 — 미인증/휴면 계정은 연결 자체가 거부됨 (`sockets/chat.js`) |
| 메시지 검증 | ✅ | 클라이언트가 보낸 `room`/`content`/`productId` 전부를 서버가 재검증: 방 형식과 참여 권한(`isUserAllowedInRoom`), 메시지 형식(`isValidMessage`), 상품 태그의 소유권(`resolveChatProduct`)까지 클라이언트 값을 하나도 그대로 신뢰하지 않음 |
| Rate Limiting | ✅ (이번에 신규 구현) | 점검 과정에서 누락을 발견하여 `utils/rateLimiter.js` + `sockets/chat.js`에 추가: 로그인 사용자 ID 기준 10초에 10건 초과 시 저장/브로드캐스트를 막고 `chat:error` 이벤트만 응답. 단일 프로세스 메모리 기반이라 다중 서버 인스턴스로 확장 시 Redis 등 공유 스토어 필요(6.2) |
| 연결 암호화 | 🟡 | 앱 자체는 평범한 HTTP/WS로 동작하며, TLS 종료는 앞단 리버스 프록시에 위임하는 구조입니다(Socket.IO는 origin이 HTTPS면 자동으로 WSS 사용). `helmet`이 HSTS 헤더와 CSP의 `upgrade-insecure-requests`는 기본 적용 중이지만, 코드 자체에 TLS 서버가 내장되어 있지 않으므로 **운영 배포 시 HTTPS 리버스 프록시 설정이 필수** (6.1) |

#### D. 안전 거래 및 신고

| 체크리스트 항목 | 상태 | 확인 내용 |
|---|---|---|
| 폼 입력 검증 | ✅ | `isValidReason`(1~500자)을 서버측으로 강제, `target_id`는 `parseInt` 후 `utils/moderation.js`의 `fileReport()`가 실제 대상(상품/사용자) 존재 여부를 DB에서 확인하고 없으면 거부 |
| 인증된 사용자 접근 | ✅ | `requireLogin`이 `POST /products/:id/report`, `POST /users/:id/report`에 적용 |
| 데이터 무결성 및 로그 관리 | ✅ | `reports` 테이블이 신고 활동의 영구 기록 역할을 하고(신고자, 대상, 사유, 시각, `target_type` CHECK 제약), `/admin/reports`에서 대상 정보(상품명/상태, 사용자 아이디/정지 여부)와 함께 조회 가능. 여기에 더해 **관리자 행위 자체의 감사 로그**(`admin_actions` 테이블, `/admin/logs`)를 신설해 누가 언제 무엇을 정지/삭제/복구했는지 별도로 기록·조회할 수 있음 |
| 신고 남용 방지 | ✅ | 자기 자신/자기 상품 신고 금지, 동일 대상 중복 신고 금지(`reports` 테이블 `UNIQUE(reporter_id, target_type, target_id)`)에 더해, 관리자 검토 프로세스(`/admin/reports`)를 새로 구현: 신고를 검토해 상품을 강제 삭제하거나 사용자를 정지(3일/7일/30일/180일/영구)할 수 있고, 오신고였다면 정지/휴면을 즉시 해제할 수 있음(`POST /admin/users/:id/reinstate`). 관리자 계정끼리는 서로 정지시킬 수 없도록 `suspendUserByAdmin()`에서 차단 |

**요약**: 21개 항목 중 **18개 완전 구현**, **3개 부분 구현**(모두 "운영 배포 시 설정 필요"로
인한 것이며, 코드 결함이 아니라 스코프상 의도적으로 남겨둔 부분 — 세션 쿠키 Secure 플래그,
세션 슬라이딩 만료, WSS는 리버스 프록시/배포 설정에 달려 있음).
미구현(❌) 항목은 없습니다. 점검 과정에서 실시간 채팅 Rate Limiting 누락을 발견해 새로
구현했고, 이후 관리자 신고 검토 기능(신고 관리·회원 관리·상품 휴지통), 파괴적 작업
재인증, 관리자 세션 단축, 관리자 행위 감사 로그를 추가로 구현해 "관리자 도구 부재"와
"관리자 계정 관리 미흡" 제한사항도 해소했습니다.

### 4.3 의존성 보안 (`npm audit`)

- `connect-sqlite3`(세션 스토어용으로 검토했던 패키지)는 내부적으로 `sqlite3` →
  `node-gyp` → `tar`를 사용하며 다수의 CVE가 보고되어 있어 **채택하지 않고**, 이미
  프로젝트에 있는 `better-sqlite3` 위에 자체 세션 스토어(`db/sessionStore.js`)를
  구현해 대체했습니다.
- `multer`는 1.x(LTS)의 알려진 취약점 때문에 `^2.0.0`으로 지정했습니다.
- 남은 `npm audit` 경고 2건(high/critical)은 `better-sqlite3`가 사전 빌드된 네이티브
  바이너리를 내려받을 때만 쓰는 `@mapbox/node-pre-gyp → tar` 체인으로, **설치 시점에만
  실행되는 빌드 도구이며 런타임 요청 처리 경로에는 포함되지 않습니다.** 현재 시점에
  npm 레지스트리에 해결 버전이 없어 알려진 리스크로 문서화하고 수용했습니다. 정기적으로
  `npm audit`을 재실행해 해결 버전이 나오면 반영해야 합니다.

### 4.4 자동화 테스트

Node.js 내장 테스트 러너(`node:test`)로 총 **82개 테스트**(단위 23개 + 통합 45개 +
결제 14개)를 작성했고 전부 통과합니다. `npm test`로도 동일하게 실행됩니다.

```
$ npm test
...
# tests 82
# pass 82
# fail 0
```

- `test/validators.test.js` (15개) — 입력 검증 함수 단위 테스트 (아이디/표시 이름/비밀번호(일반+관리자)/가격/상품명/신고사유/배송 정보(받는 분 성함·주소·상세 주소·전화번호·요청사항) 형식)
- `test/rateLimiter.test.js` (3개) — 슬라이딩 윈도우 rate limiter 단위 테스트 (한도 초과 감지, 키별 독립성, 시간 경과 후 리셋)
- `test/suspension.test.js` (5개) — 정지 기간 계산/판정 로직 단위 테스트 (기간별 만료 시각, 영구 정지 판정, 만료된 정지는 무효 처리)
- `test/payments.test.js` (14개) — `utils/toss.js`의 `confirmPayment`를 `node:test`의 `t.mock.method`로 스텁하여(실제 토스 서버 호출 없이) 검증:
  - 결제 성공 시 판매자 잔액은 적립되지만 상품이 자동으로 판매완료 처리되지는 않는지(3.7 참고) + 같은 콜백을 다시 호출해도 중복 적립되지 않는지(idempotency)
  - 판매자가 `POST /products/:id/confirm-sale`로 판매완료+삭제 처리를 할 수 있는지, 결제 전에는/구매자나 제3자는/판매자가 아니면 못 하는지, 확인 대기 중에는 재구매가 막히는지
  - **판매 취소("나중에")**: 판매자가 `POST /products/:id/decline-sale`을 호출하면 적립됐던 잔액이 정확히 회수되고, 상품이 다시 판매중으로 돌아가 다른 사용자가 실제로 구매를 완료할 수 있는지, 결제 전에는/구매자나 제3자는 취소할 수 없는지, 취소된 주문의 옛 성공 콜백 URL을 다시 열어도 재승인·재적립되지 않는지(3.9 참고), 구매자에게 취소 알림이 가는지
  - 콜백의 금액이 주문 금액과 다르면 Toss confirm API를 아예 호출하지 않고 거부하는지(호출 횟수 0회 확인)
  - 다른 로그인 사용자가 남의 주문 콜백을 완료 처리할 수 없는지
  - Toss 승인 자체가 실패하면 적립 처리가 전혀 일어나지 않는지
  - `/payments/fail` 리다이렉트가 대기 중이던 주문을 실패 처리하는지
  - 구매자/판매자 양쪽의 거래 내역 화면에 각각 표시되는지
  - 관리자 전체 거래 내역 화면에서 조회 가능하고 일반 사용자는 403인지
  - **판매 알림 생성 + 읽음 처리**: 결제 완료 후 판매자 홈 화면의 알림 아이콘이 "새 알림" 상태(`bell-alert.png`)로 바뀌고, `/notifications` 조회 후 다시 기본 아이콘(`bell.png`)으로 돌아가는지
  - **판매 알림 실시간 푸시**: 판매자가 접속해 있으면 Socket.IO로 `notification` 이벤트를 즉시 받는지
  - **배송 정보 스냅샷 노출**: 거래 내역 화면에서 구매자·판매자 모두 주문에 저장된 배송 정보를 볼 수 있는지
  - **배송 정보 입력/기본 배송지 재사용**: 형식에 안 맞는 배송 정보(너무 짧은 주소 등)는 결제 페이지로 못 넘어가고 payments 행도 생기지 않는지, "기본 배송지로 저장"을 체크하면 다음 구매 폼에 자동으로 채워지는지
  - **표시 이름이 아이디를 대체하는지(3.11 참고)**: 상품 상세/거래 내역/공개 프로필/후기에 로그인 아이디가 아니라 표시 이름이 보이는지, 아이디 문자열은 그 어디에도 노출되지 않는지 — 지금까지 자동화 테스트가 없었던 "상대방 후기 작성"(`POST /payments/:id/review`) 기능도 이 테스트에서 함께 검증
- `test/integration.test.js` (45개) — 실제 서버를 임시 포트+임시 DB로 띄워 진행하는 통합 테스트:
  - **표시 이름 실시간 중복 확인 API**: 이미 쓰이는 이름/비어 있는 이름 각각에 정확한 `{ available }`을 반환하는지, 로그인한 사용자가 자기 자신의 현재 이름을 조회할 때는 "사용 가능"으로 나오는지(단, 다른 사람이 같은 이름을 조회하면 여전히 "사용 중"으로 나오는지), 형식이 안 맞는 입력(공백만 등)은 에러 대신 그냥 "사용 불가"로 응답하는지
  - **표시 이름 중복 거부 + 형식 완화(3.11 후속 참고)**: 회원가입/마이페이지 양쪽에서 이미 다른 계정이 쓰고 있는 표시 이름은 409로 거부되는지, 반대로 밑줄·특수문자·이모지·1글자처럼 예전엔 막혔던 입력이 이제 통과하는지, 30자 초과나 빈 문자열은 여전히 거부되는지, 자기 자신의 기존 표시 이름을 그대로 다시 저장해도 "중복"으로 오인되지 않는지
  - **버그 수정 회귀 테스트: 프로필 저장과 비밀번호 변경이 서로 독립적인지**: 비밀번호 필드가 아예 없는 프로필(표시 이름) 저장이 성공하는지, 프로필 요청에 엉뚱한 `currentPassword` 값이 섞여 들어가도(자동완성 등을 흉내) 무시되고 실제 비밀번호는 그대로인지(별도 클라이언트로 원래 비밀번호 로그인까지 확인), `/mypage/password`는 그 자체로 여전히 현재 비밀번호 검증을 요구하는지
  - **버그 수정 회귀 테스트: 마이페이지 저장이 그 자리에서 반영되는지**: `POST /mypage` 응답(리다이렉트 후 재조회가 아니라 저장 직후의 그 응답)에 새로 저장한 표시 이름과 헤더의 "마이페이지 (...)" 문구가 이미 반영돼 있는지 확인
  - **채팅 알림 아이콘의 신뢰성(3.10 참고)**: 소켓 연결을 전혀 만들지 않고 순수 HTTP 페이지 로드만으로 안 읽은 DM에 대한 채팅 아이콘 알림이 뜨는지("라이브 이벤트를 놓친 상황"을 그대로 재현), DM 방을 열면 다시 원래 아이콘으로 돌아오는지, 다른 사람에게 간 메시지는 영향을 주지 않는지 + 서버가 `chat:new` 라이브 이벤트를 실제로 수신자에게만 쏘는지(회귀 테스트)
  - **대화 상대별 안 읽은 개수 배지**: 두 사람에게서 각각 다른 개수의 메시지를 받았을 때 채팅 목록에 상대방별로 정확한 개수가 표시되는지, 한 상대방의 스레드를 열면 그 사람 배지만 사라지고 다른 사람 배지는 그대로인지
  - **상품 검색**: `?q=` 검색어로 상품명이 필터링되는지, 결과 없을 때 안내 문구가 뜨는지
  - **구매 가드**: 본인 상품 구매 차단, 차단된 상품 구매 차단, 이미 판매완료된 상품 구매 차단
  - **결제 미설정 안내**: `TOSS_CLIENT_KEY`가 없으면 에러 대신 "결제 기능 준비 중" 안내가 뜨는지 (실제 `.env`에 키가 있어도 이 테스트는 항상 강제로 비워서 검증)
  - **찜 기능**: 찜하기/찜 해제가 `/favorites` 목록에 즉시 반영되는지, 본인 상품은 UI에도 서버에도 찜이 안 되는지
  - **파비콘/매니페스트**: `/icon.png`, `/manifest.json`이 정상 응답하는지
  - 회원가입 유효성 검증(표시 이름 포함), 아이디 중복 거부
  - 마이페이지에서 표시 이름을 바꾸면 형식 검증을 거쳐 저장되고, 헤더 등 화면에 곧바로 반영되는지
  - 로그인 실패, 휴면 계정 로그인 차단
  - CSRF 토큰 없는 요청 거부
  - 상품 CRUD 및 소유자 권한 검증 (타인이 수정/삭제 시도 시 403)
  - 상품 목록엔 이름만 노출되고 가격은 상세 페이지에서만 노출되는지 확인
  - 자기 상품/자기 자신 신고 거부, 중복 신고 거부
  - 신고 임계치 도달 시 상품 자동 차단(비소유자 404, 소유자는 계속 조회 가능)
  - 신고 임계치 도달 시 사용자 자동 휴면 전환 및 로그인 차단
  - Socket.IO 전체 채팅 브로드캐스트 확인
  - **채팅 스팸 rate limiting**: 짧은 시간에 메시지를 과도하게 보내면 `chat:error`가 오고 10건을 넘는 메시지는 브로드캐스트되지 않는지 확인
  - **DM 대화 상대 사이드바 회귀 테스트**: 메시지를 주고받은 뒤 양쪽 모두의 "대화 상대" 목록에 서로가 뜨는지 확인 (숫자 바인딩 버그 재발 방지)
  - **채팅-상품 연동**: 상품 페이지에서 건 채팅에 상품 태그가 붙고, 새로고침해도 유지되는지 확인
  - **채팅-상품 연동 위조 방지**: 대화 참여자 소유가 아닌 상품 ID를 강제로 붙이면 무시되는지 확인
  - 권한 없는 1:1 채팅방에 메시지를 보내도 DB에 저장/브로드캐스트되지 않는지 확인
  - **관리자 접근 제어**: 일반 사용자는 관리자 페이지 4곳(신고/회원/휴지통/로그) 모두 403으로 차단되고, 관리자 API를 직접 호출해도 상태가 바뀌지 않는지 확인
  - **관리자 신고 조회**: 접수된 신고가 대상 상품/사용자 정보와 함께 관리자 화면에 표시되는지 확인
  - **사용자 정지(기간제)**: 관리자가 3일 정지를 적용하면 만료 전까지 로그인이 차단되는지 확인
  - **사용자 정지(영구) 및 해제**: 영구 정지 후 로그인 차단, `reinstate` 처리 후 다시 로그인 가능한지 확인
  - **관리자 간 상호 보호**: 관리자가 다른 관리자를 정지시킬 수 없는지 확인
  - **상품 소프트 삭제 + 복구**: 관리자가 삭제한 상품이 DB에는 남되 공개 페이지에서는 404가 되고, 휴지통에서 복구하면 다시 보이는지 확인
  - **휴지통 영구 삭제 재인증**: 잘못된 비밀번호로는 영구 삭제가 안 되고, 올바른 비밀번호일 때만 DB에서 완전히 사라지는지 확인
  - **영구 정지 재인증**: 잘못된 비밀번호로는 영구 정지가 적용되지 않고, 올바른 비밀번호일 때만 적용되는지 확인 (기간제 정지는 비밀번호 불필요)
  - **회원 관리 화면**: 신고당한 적 없는 사용자도 `/admin/users` 목록에 뜨고 그 자리에서 바로 정지할 수 있는지 확인
  - **관리자 감사 로그**: 정지 작업 후 `/admin/logs`에 어떤 관리자가 어떤 작업을 했는지 기록되는지 확인
  - **관리자 세션 단축**: 관리자로 로그인한 세션의 쿠키 만료 시각이 일반 계정보다 짧게(≤2시간) 설정되는지 확인
  - **마이페이지 기본 배송지 저장/조회/삭제**: 형식이 안 맞는 주소는 거부되고, 저장한 값이 새로고침 후에도 남아 있으며, 빈 값으로 다시 저장하면 지워지는지 확인

테스트는 `DB_PATH`, `REPORT_THRESHOLD_*`, `AUTH_RATE_LIMIT_MAX` 환경변수로 운영 DB와
분리된 임시 SQLite 파일 및 낮은 임계치를 사용하도록 격리했습니다 (`db/database.js`의
`DB_PATH` 오버라이드).

### 4.5 수동 테스트로 확인한 항목 (자동화하지 않음)

- 실제 이미지 파일 업로드 후 상세/수정 페이지에서 미리보기 렌더링 확인 (Node `fetch` +
  `FormData`로 실제 PNG 바이너리 업로드까지 검증, `test-upload.js` 스크립트로 1회성 확인)
- 서버 재시작 후에도 로그인 세션이 유지되는지 (SQLite 세션 스토어 동작 확인)
- 정상적으로 서버가 기동되고 정적 자원(css, socket.io 클라이언트 스크립트)이 200으로
  응답하는지

---

## 5. 실행 방법

```bash
npm install
cp .env.example .env   # 필요 시 값 수정 (SESSION_SECRET은 반드시 변경 권장)
npm start               # http://localhost:3000
```

개발 중 자동 재시작이 필요하면 `npm run dev` (Node 22의 `--watch` 사용).

관리자 계정은 웹 회원가입으로 만들 수 없고, 서버에 접근 가능한 사람만 아래 명령으로
생성/승격할 수 있습니다 (아이디 8~20자, 비밀번호 규칙은 4.2 참고):

```bash
npm run create-admin -- <아이디> <비밀번호>   # 신규 관리자 계정 생성
npm run create-admin -- <아이디>              # 이미 있는 계정을 관리자로 승격
```

데모용 판매자 5명 + 상품 10개를 채우려면: `npm run seed` (이미 시드되어 있으면 아무것도
하지 않고 종료합니다).

테스트:

```bash
npm test
```

### 환경변수 (`.env`)

| 변수 | 기본값 | 설명 |
|---|---|---|
| `PORT` | 3000 | 서버 포트 |
| `SESSION_SECRET` | (개발용 기본값) | 세션 서명 키. **운영 배포 전 반드시 긴 랜덤 값으로 교체** |
| `REPORT_THRESHOLD_PRODUCT` | 5 | 상품 자동 차단 임계 신고 수 |
| `REPORT_THRESHOLD_USER` | 5 | 사용자 자동 휴면 전환 임계 신고 수 |
| `AUTH_RATE_LIMIT_MAX` | 20 | 로그인/회원가입 15분당 최대 요청 수 |
| `TOSS_CLIENT_KEY` | (없음) | 토스페이먼츠 클라이언트 키. 비어 있으면 "구매하기"가 에러 대신 "결제 기능 준비 중" 안내만 표시 |
| `TOSS_SECRET_KEY` | (없음) | 토스페이먼츠 시크릿 키. 결제 승인(confirm) 서버-서버 호출에만 사용, 절대 클라이언트로 내려가지 않음 |

---

## 6. 유지보수

### 6.1 운영 배포 전 점검 사항

- `SESSION_SECRET`을 프로젝트 저장소와 무관한 긴 랜덤 문자열로 교체
- HTTPS 종단(리버스 프록시 또는 로드밸런서)을 앞단에 두고 `NODE_ENV=production`으로
  실행해 세션 쿠키 `secure` 플래그가 활성화되도록 설정
- `data/`, `public/uploads/`를 정기적으로 백업 (SQLite 파일 기반이라 파일 복사만으로 백업 가능)
- `npm audit`을 정기적으로 실행해 신규 취약점 여부 확인 (특히 [4.3](#43-의존성-보안-npm-audit)에
  기록한 `better-sqlite3` 빌드 체인 관련 해결 버전이 나왔는지 확인)
- `TOSS_CLIENT_KEY`/`TOSS_SECRET_KEY`를 **운영(라이브) 키**로 교체 — 테스트 키로 운영하면
  실제 결제가 전부 테스트 결제로 처리됩니다. 토스페이먼츠 개발자센터에서 실제 사업자
  등록/심사를 거쳐야 라이브 키가 발급됩니다.

### 6.2 알려진 제한사항 및 향후 과제

- **2단계 인증(MFA) 없음**: 관리자 로그인은 일반 계정과 동일하게 아이디/비밀번호 한
  단계뿐입니다. 세션을 짧게(2시간) 하고 파괴적 작업에 재인증을 요구하는 정도로만
  방어하고 있고, TOTP 등 진짜 2단계 인증은 구현하지 않았습니다.
- **판매자 잔액의 실제 출금(정산) 기능 없음**: `users.balance`는 플랫폼 내부에서만
  의미 있는 숫자이고, 이를 실제 은행 계좌로 출금해주는 기능은 없습니다. 진짜 정산을
  구현하려면 토스페이먼츠의 지급대행/정산 API 계약이나 별도 전자금융업 라이선스가
  필요해 이번 스코프에서 제외했습니다 (1.7 참고).
- **결제 취소/환불 기능 없음**: 구매자가 결제를 완료한 뒤 취소하거나, 판매자/관리자가
  환불을 처리하는 기능이 없습니다. 토스페이먼츠는 결제 취소 API(`POST
  /v1/payments/{paymentKey}/cancel`)를 제공하므로, 다음 단계로 구매자 "주문 취소"
  또는 관리자 "환불 처리" 버튼을 `/payments/history`·`/admin/payments`에 추가하는
  것을 권장합니다.
- **결제 웹훅 미사용**: 결제 승인은 `successUrl` 리다이렉트 시점에만 확인합니다.
  사용자가 결제는 완료했지만 `successUrl`로 돌아오기 전에 브라우저를 닫는 등 리다이렉트가
  유실되면 결제는 Toss 쪽에는 잡히지만 우리 DB에는 `pending`으로 남을 수 있습니다.
  토스페이먼츠의 웹훅(서버가 결제 상태 변경을 직접 통지받는 방식)을 추가로 연동하면
  이런 유실 케이스를 보완할 수 있습니다.
- **단일 프로세스 구조**: Socket.IO가 별도 어댑터(Redis 등) 없이 단일 프로세스로 동작하므로
  다중 인스턴스로 수평 확장 시 채팅 브로드캐스트와 실시간 알림 푸시가 인스턴스 간에
  전달되지 않습니다(같은 사용자가 다른 인스턴스에 붙어 있으면 토스트를 못 받고, 다음
  로그인 때 `/notifications`에서만 확인 가능). 같은 이유로 채팅 rate limiter
  (`utils/rateLimiter.js`)도 프로세스 메모리에만 카운트를 저장하므로, 로드밸런서 뒤에
  여러 인스턴스를 두면 사용자가 인스턴스를 오가며 제한을 우회할 수 있습니다. 향후
  트래픽 증가 시 `@socket.io/redis-adapter`와 Redis 기반 rate limiter 도입이 필요합니다.
- **알림 채널이 인앱/실시간뿐**: 이메일이나 브라우저 푸시(웹 푸시) 알림은 없어서, 결제가
  완료돼도 판매자가 사이트에 로그인해서 직접 확인하기 전까지는 알 방법이 없습니다.
- **"찜한 상품이 곧 품절/가격 변동" 알림 없음**: 찜 기능은 목록 보관만 하고, 찜한 상품이
  판매완료되거나 가격이 바뀌어도 별도로 알려주지 않습니다.
- **채팅 메시지 페이지네이션 없음**: 최근 50건만 불러오며, 과거 메시지 무한 스크롤은
  미구현입니다.
- **상품 목록 페이지네이션 없음**: 상품 수가 많아지면 홈 화면 목록 쿼리에 `LIMIT`/커서
  기반 페이징 추가가 필요합니다.
- **이미지 내용 검증 없음**: MIME 타입/확장자만 검사하며, 실제 이미지 픽셀 데이터 검증
  (예: 악성 폴리글랏 파일)이나 바이러스 스캔은 하지 않습니다. 공개 서비스로 전환 시
  `sharp` 등으로 재인코딩하여 저장하는 방식을 권장합니다.
- **회원가입 시 이메일 인증 없음**: "아이디/비밀번호 찾기"(3.6 참고)는 구현했지만, 가입할 때
  입력한 이메일이 실제로 본인 소유인지 확인하는 절차(인증 메일 발송 → 링크 클릭)는 없습니다.
  즉 남의 이메일 주소를 잘못(또는 의도적으로) 입력해도 가입은 그대로 됩니다 — 다만 그 경우
  실제로는 본인이 그 이메일함에 접근할 수 없으니 "비밀번호 찾기"의 임시 비밀번호를 받아볼 수
  없어 자기 계정 복구에만 불리해질 뿐, 다른 사람 계정을 공격하는 경로는 아닙니다.
- **비밀번호 재설정 이메일은 SMTP 미설정 시 실제 발송되지 않음**: `.env`에 SMTP 값을 넣지
  않으면 임시 비밀번호가 이메일 대신 화면에 "개발 모드"로 표시됩니다(3.6 참고). 실제 운영
  환경에서는 SMTP를 반드시 설정해야 합니다.
- **마이페이지에서 이메일/이름/생년월일 수정 불가**: 회원가입 때만 입력받고, `/mypage`에서는
  소개글·표시 이름·비밀번호·기본 배송지만 바꿀 수 있습니다(이메일/이름/생년월일은 여전히
  수정 UI가 없음). 그래서 이 기능 이전에 가입한 계정(이메일이 `NULL`)은 스스로 이메일을
  등록해 "비밀번호 찾기"를 쓸 수 있게 될 방법이 현재는 없습니다(관리자가 DB를 직접 고치는
  것 외에는). 다음으로 추가하면 좋을 기능입니다.

### 6.3 코드 변경 시 체크리스트

새 라우트나 폼을 추가할 때 다음을 빠뜨리지 않았는지 확인하세요.

- [ ] 상태를 변경하는 요청(POST/PUT/DELETE)인가? → 폼에 `_csrf` hidden input 추가
- [ ] 로그인이 필요한가? → `requireLogin` 미들웨어 적용
- [ ] 관리자만 접근해야 하는가? → `requireAdmin` 미들웨어 적용 (`requireLogin`으로 대체하지 말 것)
- [ ] 특정 사용자 소유 리소스를 다루는가? → 서버에서 소유자 ID 비교 후 403 처리
- [ ] 사용자 입력을 받는가? → `utils/validators.js`에 대응하는 검증 함수 추가/재사용
- [ ] DB 쿼리를 새로 작성하는가? → 반드시 `?` 플레이스홀더 사용, 문자열 결합 금지
- [ ] 화면에 사용자 입력을 그대로 출력하는가? → EJS `<%= %>` 사용 (절대 `<%- %>` 금지),
      클라이언트 JS에서는 `textContent`만 사용
