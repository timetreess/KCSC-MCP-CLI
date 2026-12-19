# README 데모 GIF

`kcsc-demo.gif`는 `demo.sh` 시나리오를 터미널로 녹화해 만든 것입니다. 손으로 편집한 화면은 없습니다.

## 시나리오

1. 저장소 clone → `npm ci` → `npm run build` → `--version`
2. `search "가설흙막이" --type KDS --limit 3`
3. `verify --text "…KDS 21 30 00 표 3.2-1… KDS 21 30 15 4.3…"`
   - `KDS 21 30 00 표 3.2-1`: 실제 조항이라 `조항 존재 확인`
   - `KDS 21 30 15`: 현행 KCSC 목록에 없는 코드라 `기준 코드 없음`

## 두 가지 녹화 방식

| 방식 | 조건 | 2·3단계 실행 |
|---|---|---|
| `live` | 환경변수 `KCSC_API_KEY`가 있고 KCSC에 접속 가능 | `node dist/src/cli/index.js`로 KCSC API 직접 조회 |
| `snapshot` | 키가 없거나 KCSC에 접속할 수 없음 | `kcsc-replay`(= `node demo/replay.mjs`)로 기록해 둔 실제 응답을 같은 CLI 코드에 넣어 재생 |

기본값(`auto`)은 키가 있으면 `live`, 없으면 `snapshot`입니다. `KCSC_DEMO_MODE=live|snapshot`으로 고정할 수 있습니다. 키는 화면에 출력하지 않습니다.

`snapshot` 방식은 화면에 재생이라고 표시합니다. 현재 저장소의 GIF는 이 방식으로 녹화했습니다(녹화 환경에서 KCSC API 접속 불가).

## snapshot 데이터

`snapshot/kcsc-2026-12-18.json`은 2026-12-18에 이 프로젝트의 MCP 서버로 KCSC를 실제 조회한 응답(`search_standard`, `get_standard`, `verify_citation`) 중 데모에 필요한 부분만 담았습니다.

- 검색 결과 1건, 인용된 코드의 CodeList 항목 1건, `KDS 21 30 00`의 3.2.1절
- `KDS 21 30 15`는 일부러 넣지 않았습니다. 같은 날 전체 현행 목록으로 `verify_citation`을 돌렸을 때 `code-not-found`가 나왔고, 그 결과를 `recorded`에 남겼습니다.
- `replay.mjs`는 CLI의 `parseArgs()`로 호출 전체를 해석해, 기록된 명령과 검색어·옵션이 모두 같을 때만 재생합니다. 다른 검색어나 문장, 추가 필터, 같은 옵션을 두 번 준 경우(CLI는 마지막 값을 씀)는 오류로 끝나므로, 기록에 없는 결과를 만들어 내지 않습니다.

재생 결과가 기록된 실제 결과와 같은지 확인:

```bash
npm run build
node demo/check-snapshot.mjs
```

## 다시 녹화하기

필요한 것: Node.js 20+, Python 3, `pip install asciinema pyte pillow`, 한글이 들어 있는 고정폭 글꼴.

```bash
# 실제 KCSC 응답으로 녹화 (권장)
KCSC_API_KEY=발급받은_키 demo/record.sh

# KCSC에 접속할 수 없는 환경
demo/record.sh
```

글꼴 기본값은 Liberation Mono + WenQuanYi Zen Hei Mono입니다. 다른 글꼴을 쓰려면 옵션을 넘깁니다.

```bash
demo/record.sh --latin-font /path/D2Coding.ttf --cjk-font /path/D2Coding.ttf --cjk-index 0
```

`record.sh`는 임시 폴더에 저장소를 새로 clone해서 녹화하므로, 작업 중인 폴더는 바뀌지 않습니다. 결과는 `demo/kcsc-demo.gif`에 덮어씁니다.
