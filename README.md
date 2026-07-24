## 환경설정

애플리케이션 설정은 `.env` 파일로 관리됩니다.
저장소에는 실제 `.env` 대신 예시 파일 `.env.example`만 포함되어 있고, 값을 비워두면
아래 표의 기본값으로 동작합니다.

```bash
cp .env.example .env   # 값 확인 후 필요 시 수정 (SESSION_SECRET은 변경 권장)
```

### 환경변수 (`.env`)

| 변수 | 기본값 | 설명 |
|---|---|---|
| `PORT` | 3000 | 서버 포트 |
| `SESSION_SECRET` | (개발용 기본값) | 세션 서명 키. **운영 배포 전 반드시 긴 랜덤 값으로 교체** |
| `NODE_ENV` | (없음) | `production`으로 설정하면 세션 쿠키 `secure` 플래그가 활성화됨 (7.1 참고) |
| `REPORT_THRESHOLD_PRODUCT` | 5 | 상품 자동 차단 임계 신고 수 |
| `REPORT_THRESHOLD_USER` | 5 | 사용자 자동 휴면 전환 임계 신고 수 |
| `AUTH_RATE_LIMIT_MAX` | 20 | 로그인/회원가입 15분당 최대 요청 수 |
| `ADMIN_PASSWORD_MAX_AGE_DAYS` | 14 | 관리자 비밀번호 최대 사용 기간(일). 초과 시 `/admin/*` 접근 시 `/admin/force-password-change`로 강제 이동 |
| `TOSS_CLIENT_KEY` | (없음) | 토스페이먼츠 클라이언트 키. 비어 있으면 "구매하기"가 에러 대신 "결제 기능 준비 중" 안내만 표시 |
| `TOSS_SECRET_KEY` | (없음) | 토스페이먼츠 시크릿 키. 결제 승인(confirm) 서버-서버 호출에만 사용, 절대 클라이언트로 내려가지 않음 |
| `SMTP_HOST` | (없음) | 비밀번호 찾기 메일 발송용 SMTP 서버 주소. 비어 있으면 임시 비밀번호가 이메일 대신 화면에 "개발 모드"로 표시 (3.6 참고) |
| `SMTP_PORT` | 587 | SMTP 포트 |
| `SMTP_USER` | (없음) | SMTP 인증 계정 |
| `SMTP_PASS` | (없음) | SMTP 인증 비밀번호(또는 앱 비밀번호) |
| `SMTP_FROM` | `SMTP_USER` 값 | 발신자 이메일 주소. 비어 있으면 `SMTP_USER`를 그대로 사용 |

---

## 실행 방법

```bash
npm install
npm start               # http://localhost:3000 (사전에 위의 .env 설정 필요)
```

개발 중 자동 재시작이 필요하면 `npm run dev` 

관리자 계정은 웹 회원가입으로 만들 수 없고, 서버에 접근 가능한 사람만 아래 명령으로
생성/승격할 수 있습니다 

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

---
