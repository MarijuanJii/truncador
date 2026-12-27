> 🌐 [English](../SECURITY.md) · [README](README.ko.md)

# Truncador — 보안 모델(v0.4.5)

Truncador는 AI 컨텍스트 압축을 위한 로컬 우선·의존성 제로 브라우저 확장이고, 선택적
로컬 러너 데몬과 멀티노드 클러스터를 함께룹니다. 이 문서는 그 보안 태세의 감사 대응
요약입니다.

## 위협 모델 — 확장

| 위협 | 완화 |
| --- | --- |
| 확장이 임의 사이트를 읽음 | `host_permissions`의 엄격한 AI 사이트 허용 목록(`chatgpt.com`, `claude.ai`, `gemini.google.com`, `chat.deepseek.com`)과 `activeTab`뿐입니다. 그 외에는 `optional_host_permissions`(`https://*/*`, `http://localhost/*`, `http://127.0.0.1/*`)를 통한 명시적 출처별 부여와 "Enable on Current Site" 클릭-부여 흐름이 필요합니다. |
| 시크릿이 스토리지 / 클립보드 / 내보내기로 새어 나감 | `redactor.js`가 API 키, Bearer/JWT 토큰, SSH & PGP 개인 키 블록, 일반적 시크릿 대입, 홈 디렉터리 사용자명(`/home/<user>` → `/home/Guest`)을 `chrome.storage.local`에 지속되거나 클립보드에 복사되거나 내보내기되기 **전에** 스크럽합니다. 모든 마스킹은 `{ redactedText, redactionCount, matchedRules }`를 반환하여 *Preview Raw Payload* 인스펙터가 정확한 통계를 보여줍니다. |
| 주입된 HTML을 통한 DOM XSS | `innerHTML` 제로 정책: 모든 동적 UI(팝업과 콘텐츠 스크립트)는 오직 `document.createElement` + `textContent`로만 구축됩니다. 이는 Trusted Types CSP 페이지(예: Gemini)에서 주입이 차단되는 것도 막아줍니다. `extension/` 어디에도 `outerHTML`, `insertAdjacentHTML` 없음. |
| 중첩 코드 펜스에 의한 프롬프트/체크포인트 오염 | `protocol.js#wrapSafeMarkdownFence`가 페이로드에서 가장 긴 백틱 연속을 계산해 한 틱 더 긴 펜스(`maxRun + 1`, 최소 3)로 감싸므로, 중첩된 ```` 블록이 체크포인트 복사 버블을 절대 깨뜨리지 않습니다. |
| 공급망 / 변조된 릴리스 | 빌드는 의존성 없는 스크립트입니다; 릴리스는 결정론적으로 패키징되고 모든 아티팩트는 검증용으로 `dist-releases/SHA256SUMS.txt`(SHA-256)에 해시됩니다. |
| 데이터 유출 | 확장은 스스로 네트워크 호출을 하지 않습니다. 모든 상태는 `chrome.storage.local` / `sessionStorage`에 삽니다; 백업은 사용자가 시작한 파일 다운로드뿐입니다. |

## 위협 모델 — 러너 & 노드 클러스터(v0.3.0 → v0.4.0 Pass 2C)

선택적 로컬 러너(`runner/truncador-runner.mjs`, 기본 `127.0.0.1:4815`)는 감사 로그,
노드 레지스트리, 세션 라우트를 노출합니다. 모든 요청이 적대적이라고 가정하고 강화되어
있습니다:

| 위협 | 완화 |
| --- | --- |
| 데몬에 대한 LAN / 드라이브바이 접근 | 기본적으로 루프백 바인딩 + Host 헤더 허용 목록 게이트 — 그 외에는 모두 `403 HOST_REJECTED`(감사 기록됨). Slowloris식 정체 요청은 유휴 시간 상한에서 죽습니다. |
| 서명되지 않거나 리플레이된 요청 | 모든 비-GET 라우트는 `X-Truncador-Sig`를 요구합니다: 타임스탬프 + 메서드 + 경로 + 본문에 대한 HMAC-SHA256으로, **부팅별** 임시 시크릿(초대 핸드셰이크로 아웃오브밴드 배포)으로 키를 씁니다. ≤60초 창 밖의 타임스탬프는 거부됩니다; 비교는 `timingSafeEqual`. 실패는 `401 BAD_SIGNATURE`를 반환하고 감사에 기록됩니다. |
| 위조 / 초과 크기 피어 프로브 응답 | `node-registry.mjs`는 프로브 본문을 하드 256 KB 캡(`MAX_PROBE_BODY_BYTES`)의 `readCappedJson`으로 스트림 처리합니다 — 무한정하거나 적대적인 JSON 본문은 메모리를 소진하는 대신 프로브를 중단시킵니다(노드는 온라인 상태를 유지하며 우아하게 저하). |
| 노드 메타데이터를 통한 터미널 탈출 주입 | 피어가 제공한 `id`, `url`, `label`, `gpu` 문자열은 정규화 전에 `stripAnsi()`(CSI/OSC/고립 ESC 제거, 고정점)를 통과하므로 ANSI 페이로드가 `/nodes` 출력이나 터미널 로그에 다시 나타날 수 없습니다. |
| 노드 정체성 교체(MITM 재등록) | Ed25519 **TOFU 키 핀**: 어떤 id에 대해 처음 본 `publicKey`(88자리 16진수 = SPKI DER)가 고정됩니다; 이후 다른 키로 upsert하면 예외가 발생하고 `POST /nodes`에서 `400`으로 표출됩니다. 핀은 메모리에만 있습니다 — 러너 재시작 시 지워지며, 아웃오브밴드 지문 검증 후 레지스트리 API(`unpin`)로 제거할 수 있습니다. |
| 감사 로그 변조(편집 / 삭제 / 복제 / 재배열) | 모든 감사 줄은 HMAC 해시 체인으로 연결됩니다: `{ chain: { prev, mac } }`, 여기서 `mac = HMAC-SHA256(auditKey, prev + "." + body)`(`runner/audit-chain.mjs`). 검증은 로테이션 한 세대를 따라가며 첫 손상 줄을 보고합니다. 아래 한계 참조 — 이는 변조 방지 değil 변조 *증거*입니다. |
| 키 파일 혼동 | 체인 키는 전용 안정 시크릿입니다(기본 `runner/audit/audit.key`, 모드 0600, gitignore됨; `TRUNCADOR_AUDIT_KEY` 환경 변수가 우선) — 매 부팅마다 회전하는 러너 시크릿이 **아니라** 의도적으로 그런 것입니다.그런 키는 체인의 닻이 될 수 없습니다. 손상된 기존 키 파일은 조용히 새 체인을 시작하는 대신 실패-닫힘(fail-closed)으로 동작합니다. |

### 감사 체인 시맨틱(무엇을 증명하는지 정밀하게)

- **엄격함**: 내부 `prev`/`mac` 연결고리. 어떤 줄이든 편집, 삭제, 복제, 재배열 또는
  삽입하면 체인이 끊기고 검증이 정확한 파일 + 줄 + 이유를 보고합니다. 체인은 내구성
  있는 쓰기 후에만 전진하므로, 실패한 추가는 갭을 남기지 않습니다.
- **소프트 제네시스**: 로테이션은 `<name>.1.jsonl`을 덮어쓰므로, 두 번의 로테이션
  후 살아남은 헤드는 잃어버린 역사를 정당하게 이어서 진행합니다. 이는 삭제된
  아카이브와 구별할 수 없으며 실패로 처리하지 않고 `fromGenesis:false`(CLI WARN)로
  보고합니다. 완전한 제네시스 커버리지를 온전히 복원하려면 `runner/audit/`를 아카이브하세요.
- **업그레이드 참고**: 레거시 비체인 `audit.jsonl`(v0.4.0 이전)은 체인닝이 켜지면
  검증에 실패합니다 — 업그레이드 시 한 번 삭제하거나 로테이션하세요.

## v0.4.5 부록 — 음성, 리스 & 면역 기억

- **Voice Co-Director 마스킹**: `[!SAY:]` / `[!ASK_VOICE:]` 발화는 합성 전에
  마스커를 통과합니다; 원시 시크릿은 스피커나 서명된 `/audio/speak` 심(모든 비-GET
  라우트처럼 HMAC 게이트됨)에 절대 도달하지 않습니다.
- **파일 소유권 리스**(`runner/lease-manager.mjs`)는 동시 편집을 조용한 덮어쓰기가
  아니라 명시적인 `409 LEASE_CONFLICT`로 바꿉니다; TTL 제한(기본 15분, 최대 60분)이라
  죽은 팀메이트가 스코프를 영구히 잠그지 않습니다.
- **항체 격리는 실패-닫힘입니다**: 실패 서명을 ≥4회 트리거한 단계는 더 많은 토큰을
  태우거나 마스킹된 콘텐츠를 재노출하기 전에 격리됩니다.

## 매니페스트 & 패키징 게이트(`scripts/audit.mjs`, `npm run audit`로 실행)

열 개의 자동화 게이트가 엄격한 제약을 강제합니다; 보안 관련 항목:

- **게이트 2** — extension/, runner/, scripts/에 동적 HTML 싱크(`innerHTML` /
  `outerHTML` / `insertAdjacentHTML` / `eval` / `new Function`) 0.
- **게이트 8** — 셸 탈출구 없음: runner/나 scripts/ 어디에도 `shell: true` 스폰 옵션
  0개와 직접 자식 프로세스 exec 싱크 0개.
- **게이트 9** — 매니페스트 CSP가 `content_security_policy.extension_pages`에
  존재하며 `'self'` 기본값, `'unsafe-inline'` / `'unsafe-eval'` / `'unsafe-hashes'`
  없음, 그리고 루프백 러너를 도달 가능하게 유지하는 `connect-src`(`127.0.0.1` +
  `localhost`).
- **게이트 10** — 필수 `host_permissions`는 정확한 사이트여야 합니다; 호스트 부분
  와일드카드(`<all_urls>`, scheme://host-star)는 `optional_host_permissions`에서만
  허용됩니다.

## 불변식(리뷰 + 테스트로 강제)

1. **동적 HTML 싱크 없음.** `extension/` 내에서 `innerHTML`, `outerHTML`,
   `insertAdjacentHTML`을 그레핑하면 아무것도 반환되면 안 됩니다.
2. **지속/표시 전에 마스킹.** 모든 스토리지 쓰기, 클립보드 쓰기, 백업 내보내기,
   페이로드 미리보기는 `TruncadorRedactor`를 통과합니다.
3. **원시 시크릿은 절대 로그에 남기지 않음.** 사용자 페이로드의 `console.log` 없음;
   카운트와 규칙 이름만 로그할 수 있습니다.
4. **결정론적 패키징.** `scripts/build-chromium.mjs` / `scripts/build-firefox.mjs`가
   동일한 파일 집합을 생성하고 `SHA256SUMS.txt`를 씁니다.
5. **런타임 npm 의존성 0.** 리포지토리 전체에서 Node.js 내장 모듈만
   (`crypto`, `fs`, `path`, `http`).

## 데이터 흐름

```
  popup.html/popup.js ──messages──▶ background.js (service worker / event page)
        │                              │
        │ redactor.js (save/export)    │ commands: Alt+Shift+C / Alt+Shift+S
        ▼                              ▼ tabs.sendMessage (+ scripting fallback)
 chrome.storage.local ◀──────── content.js (AI hosts only)
                                    │      │
                          selectors.js   protocol.js / i18n.js
                          (DOM finders)  (tags, fences, labels)
```

- `popup` ↔ `background`: 설정, snooze 알람, 체크포인트 요청.
- `background` ↔ `content`: capture/checkpoint/insert-prompt 메시지; 콘텐츠 스크립트는
  허용된 출처에서만 실행됩니다.
- `protocol.js`는 정규 와이어 태그(`[!FOCUS:]`, `[!CHECKPOINT]`, …)를 정의하며 이
  태그들은 UI 언어와 무관하게 **항상 영어**입니다; `i18n.js`는 사람 대상 라벨만
  로케라이즈합니다.

## 알려진 한계(정직한 목록)

1. **외부 앵커 없이는 꼬리 절단을 탐지할 수 없습니다.** 쓰기 접근이 있는 공격자는
   마지막 줄들을 버리고 아무것도 다시 스탬프하지 않을 수 있습니다 — 체인은 새 꼬리까지
   여전히 검증됩니다. `npm run audit:logs`가 헤드 mac을 출력합니다; 절단 탐지를 위해
   이를 머신 밖에 기록하거나(`audit.jsonl`를 읽기 전용/기계 밖으로 배포)하세요.
2. **체인 키는 로그와 같은 호스트에 있습니다.** 루트 수준 공격자는 둘 다 읽고 위조된
   역사를 재서명할 수 있습니다. 체인은 가벼운 변조에 대한 기준선을 높이고 포렌식
   증거를 제공하지만, 원격 attestation(원거리 검증) 시스템이 아닙니다.
3. **TOFU 핀은 휘발성입니다.** 러너 재시작 시 지워지므로, 재시작 후 하나의 업타임
   창 안에서만 일어나는 키 교체는 첫 등장으로 수용됩니다. 높은 신뢰도의 플릿에서는
   아웃오브밴드 지문 확인과 짝을 이루세요.
4. **레거시 로그는 한 번 실패합니다.** v0.4.0 이전에서의 업그레이드: 검증 결과를
   신뢰하기 전에 기존 비체인 `audit.jsonl`을 삭제하거나 로테이션하세요.
