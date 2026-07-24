// Kakao(Daum) 우편번호 서비스 팝업 — 도로명주소를 입력칸에 채워주고, 상세 주소(동/호수 등)는
// 사용자가 이어서 직접 입력한다. .open()은 새 창이 아니라 현재 페이지 위에 iframe 레이어를
// 띄우는 방식이라, script-src(https://t1.daumcdn.net)뿐 아니라 frame-src에도 실제로 iframe이
// 뜨는 출처(postcode.map.daum.net과 postcode.map.kakao.com — 다음/카카오 도메인 통합 과정이라
// 둘 다 쓰일 수 있어 둘 다 허용)를 CSP에 등록해야 한다 (app.js 참고). 처음엔 별도 창일 거라
// 착각해 frame-src를 빼먹었다가 "이 콘텐츠는 차단되어 있습니다" CSP 차단 화면을 보고서야
// 발견해 수정했다.
document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('[data-address-search]').forEach((button) => {
    button.addEventListener('click', () => {
      if (typeof daum === 'undefined') return;
      const target = document.getElementById(button.dataset.addressSearch);
      if (!target) return;
      new daum.Postcode({
        oncomplete(data) {
          const road = data.roadAddress || data.jibunAddress;
          target.value = `(${data.zonecode}) ${road} `;
          target.focus();
          if (target.setSelectionRange) target.setSelectionRange(target.value.length, target.value.length);
        }
      }).open();
    });
  });
});
