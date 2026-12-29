> 🌐 [English](../RECIPES.md) · [README](README.ru.md)

# Truncador — Рецепты

Практические конфигурации — от одиночного стола до вычислительного Squads из компании друзей: живые части помечены как таковые, хвосты роадмапа указывают на [ARCHITECTURE.ru.md](ARCHITECTURE.ru.md).

---

## Аппаратные пары → модели (скопируйте-вставьте)

Три проверенных класса VRAM, сопоставленные с ролями стека. Каждый сервер привязывается к `127.0.0.1`; Sentinel gate ограничивает промпты пресет-бюджетом каждой роли.

| VRAM | Машина | Роль(и) в стеке | Модель | Бюджет |
|---|---|---|---|---|
| 8 GB | Turing GTX 1080 | Verifier / Scout | `Qwen2.5-Coder-3B` или `Qwen3-4B` (Q4) | пресет ≤1,800 ток |
| 12 GB | RTX 4070 Ti / RTX 3060 | Workhorse | `Qwen2.5-Coder-7B/14B`; рек. `Qwen4-35B-A3B` `UD-Q4_K_XL` | пресет ≤4,096 ток |
| 24 GB | 2× RTX 3060 | Локальный Architect + параллельные Workhorses | `Qwen4-35B-A3B` `UD-Q4_K_XL`, разделённый по обеим картам; Workhorses `Qwen2.5-Coder-14B` ×2 | 8,192 ctx / ≤4,096 ток |

```sh
# --- 8 GB Turing GTX 1080 → Verifier / Scout ----------------------------
llama-server -m Qwen2.5-Coder-3B-Instruct-Q4_K_M.gguf \
  -c 2048 --host 127.0.0.1 --port 4811   # gate caps prompts at 1,800 tok

# --- 12 GB RTX 4070 Ti / 3060 → Workhorse --------------------------------
llama-server -m Qwen2.5-Coder-14B-Instruct-Q4_K_M.gguf \
  -c 4096 --host 127.0.0.1 --port 4812
# Rec upgrade: Qwen4-35B-A3B UD-Q4_K_XL (~21 GB) — MoE with 3B active params,
# so offload experts to RAM (--n-cpu-moe) and decode stays fast on 12 GB.

# --- 24 GB 2× RTX 3060 → Local Architect + parallel Workhorses ----------
# Mode A — Local Architect: Qwen4-35B-A3B UD-Q4_K_XL layer-split across cards
llama-server -m Qwen4-35B-A3B-UD-Q4_K_XL.gguf \
  --tensor-split 1,1 -c 8192 --host 127.0.0.1 --port 4820
# Mode B — parallel Workhorses: one Qwen2.5-Coder-14B per card (~9 GB each),
# serving split queues or conditional [!RACE: n=2] dispatch:
CUDA_VISIBLE_DEVICES=0 llama-server -m Qwen2.5-Coder-14B-Q4_K_M.gguf -c 4096 --port 4821
CUDA_VISIBLE_DEVICES=1 llama-server -m Qwen2.5-Coder-14B-Q4_K_M.gguf -c 4096 --port 4822
```

### Тиры Host / Sidecar и термальный failover (v0.3.0 Pass 4)

Три тира масштабирования, один вид флота — 👑 **Host** это машина, на которой крутится раннер (127.0.0.1:4815); 🛰️ **Sidecars** — пир-машины в вашей LAN/Tailscale-сети, регистрирующиеся через Ed25519 ZK-рукопожатие (нативный node:crypto; `POST /nodes/zk-challenge` → подпись → `POST /nodes/zk-verify` → токен на 5 минут).

| Тир | Машина | Что там крутится |
|---|---|---|
| 👑 Host | десктоп Ryzen 7 5800X3D + RTX 4070 Ti 12GB | Демон раннера + llama-server (Architect / Workhorse) |
| 🛰️ Sidecar | машина GTX 1080 8GB в LAN/Tailscale | пир `TRUNCADOR_NODES`; роли Verifier / Scout |
| 🛰️ Fleet | 2+ sidecar | `selectNodeForRole()` веерно раздаёт; однослотовые машины остаются последовательными |

- **Термальный сторожевой таймер**: любой узел, сообщающий `gpuTempC` выше 82 °C, обходится автоматически (`fallbackReason: "thermal_throttle"`); doctor/попап помечают горячие узлы ⚠️.

---

### v0.5.0 → v0.6.0 — от команды до готового стека

`npm run setup` запускает тюнер железа и проверку стека разом (GPU-тир, план llama-server, URL `/deck`); затем откройте `http://127.0.0.1:4815/deck` для веб-кока — живые SSE-стримы Sentinel/Antibody, доска аренд, перетаскиваемая полоса Time-Lapse, вкладки Topology/Briefing.

- **Адаптивное перестроение передач** (`[!SHIFT_ROLE]`) hot-swap Workhorse ↔ Architect под давлением VRAM — сессионный ledger 0600, потолок 2,400 токенов, breaker.
- **Кворум и прогрессивный облачный rescure**: деструктивные шаги требуют кворума 2-of-2; сбои экалируют local → cloud (редактированный) → человек, без тихих повторов.
- **v0.6.0**: журнал шагов crash-resume, бенчмаркер `/arena`, контрастивная дистилляция уроков Top-2 + экспорт подписанных cartridge (`POST /architect/cartridge/export`).

---

## Рецепт 1 — Одиночный: RTX 4070 Ti 12GB + фронтир Architect в облаке

**Живо сегодня.** Эталонная конфигурация: локальный Workhorse на RTX 4070 Ti, фронтир-модель в облаке как Architect, Truncador склеивает их вместе.

### Железо и роли

| Роль | Модель | Где | Бюджет |
|---|---|---|---|
| Architect | Фронтир в облаке (планирование) | Облако | n/a — только планы |
| Workhorse | Локальная 12GB модель | RTX 4070 Ti | пресет 4,096 токенов |

### Точный рабочий процесс тестов и сборки

```sh
# 1. Clone and verify the repo is green before touching anything
cd truncador
node --test tests/          # full suite: redactor, protocol, chunker, i18n, runner, nodes, sandbox…
node scripts/audit.mjs      # LOC ceiling, no dynamic HTML sinks, locale parity, icon wiring

# 2. Build both browser targets
node scripts/build-chromium.mjs   # → dist-chromium/ + dist-releases/truncador-*.zip + SHA256SUMS.txt
node scripts/build-firefox.mjs    # → dist-firefox/ + .zip/.xpi

# 3. Start the local daemon (keep TRUNCADOR_SECRET on this machine only)
node runner/truncador-runner.mjs
# → listening on http://127.0.0.1:4815, prints TRUNCADOR_SECRET=...

# 4. Load unpacked
#    Brave/Chrome: brave://extensions → Developer mode → Load unpacked → dist-chromium/
#    Firefox:      about:debugging#/runtime/this-firefox → Load Temporary Add-on → dist-firefox/manifest.json
```

### Цикл сессии

1. Откройте попап (`Alt+T`). Pro → Presets → **Hardware Auto-Configure** → `RTX 4070 Ti — 4,096 tokens`. Это пишет `[!CONSTRAINTS]` и взводит бюджет чанкера.
2. Вставьте план облачного Architect во вкладку Workhorse. Если он превышает 4,096 токенов, **Chunk & Send** режет его на части `[CHUNK i/N]` (авто-режим с задержкой 1.5с; 🛑 или `Alt+Shift+K` отменяет посреди потока).
3. Каждый QA-шаг проходит через Sentinel gate на раннере: PASS тихий, FAIL даёт отредактированный чек ≤180 токенов. Два подряд сбоя того же `stepId+diffSignature` → `ESCALATION_REQUIRED` (правило 3 ударов).
4. Перед закрытием сессии: **Deep Save** (структурированная схема ≤1,200 токенов) или **Compact Send** (≤180 токенов). На следующий день вставьте хэндофф в свежий контекст — `[!STATELESS]` заставляет модель перечитать, а не доверять памяти.
5. Если AI-хэндофф переопределяет ваши сохранённые дефолты, появляется баннер **AI Override HUD** в верхнем доке; запертые оси защищены, и всё автоматически откатывается.

---

## Рецепт 2 — Разнородная мульти-GPU машина (дружелюбная к майнинговым райзерам)

**Живое ядро + хвост чертежа.** Реестр узлов, маршрутизация ролей 🔒 Locked / 🔄 Dynamic и песочница Saboteur `--network=none` живы (ARCHITECTURE.md §10); закрепление портов/ролей через `CUDA_VISIBLE_DEVICES` (§11) — оставшийся чертёж: клей федерации ещё не выпущен.

**Машина:** RTX 4070 Ti 12GB (x16) + RTX 3060 12GB (райзер x4) + GTX 1080 8GB (райзер x1). Три разных класса VRAM, три ширины линий PCIe — суть в том, что Truncador относится к ним как к *трём узлам*, а не одному GPU.

### Живой кластер узлов

Пиры берутся из `TRUNCADOR_NODES` (JSON-массив или URL через запятую) либо `~/.config/truncador/nodes.json`, зондируются по живому каналу (`GET /health` + `/props` llama-server) и отдаются раннером на `GET /nodes`:

```json
[
  { "id": "rig-main", "url": "http://127.0.0.1:4815", "roles": ["workhorse"], "roleMode": "locked" },
  { "id": "rig-3060", "url": "http://192.168.1.40:4815", "roles": ["verifier", "observer"],
    "roleMode": "dynamic", "sandbox": "podman" }
]
```

Затем `selectNodeForRole()` маршрутизирует детерминированно: онлайн-узлы, предлагающие роль со свободными слотами, закреплённые специалисты прежде динамических резервов, ничьи решаются по большему числу свободных слотов, затем по id. Переключайте любой узел между 🔒 Locked и 🔄 Dynamic в панели **Node Cluster** попапа (Pro → Bridge), регистрируйте/удаляйте пиров через HMAC-подписанный `POST /nodes` и проверяйте здоровье стека командой `node scripts/doctor.mjs`.

### Закрепление ролей через `CUDA_VISIBLE_DEVICES`

```sh
# One process per role, each pinned to a physical device index.
CUDA_VISIBLE_DEVICES=0 node runner/truncador-runner.mjs   # Workhorse  → 4070 Ti, 4,096 tok preset
CUDA_VISIBLE_DEVICES=1 node runner/truncador-runner.mjs   # Distiller  → 3060,    compact-send compressor
CUDA_VISIBLE_DEVICES=2 node runner/truncador-runner.mjs   # Verifier   → 1080 8GB, 1,800 tok preset (Turing)
```

Правила, которые заставляют разнородное железо работать:

- **Никакого разделения тензоров по PCIe.** Единственный межузловой payload — JSON-диффы <10 KB (чекпоинты, чеки, результаты шагов). Латентность линии райзера никогда не касается весов модели.
- **Бюджеты остаются по ролям.** Узел Turing держит пресет 1,800 токенов и агрессивно нарезает; фактор HardwareFit у Dispatcher просто маршрутизирует большие шаги на 4070 Ti.
- **Verifier на самой слабой карте — это нормально** — QA-шаги это запуски команд, а не генерация. Держите Saboteur (`--network=none` реплеи хаоса) на 1080: ему нужно лишь доказать офлайн-деградацию, ничего больше.
- **Никакого пайплайнного параллелизма.** Чекпоинт-дифф на 4,096 токенов стоит килобайты; шард KV-cache через линии x1 стоит миллисекунд на токен — навсегда.

---

## Рецепт 3 — Ночной Away Mode и Saboteur → Audit → Modularize

**Живо (v0.2.3+).** Вы уходите; Squad продолжает работать в рамках и звонит вам только когда нужно решение.

### Механика Away Mode

- **stdin-адаптеры с закреплённым cwd**: каждая порождённая сессия закреплена за свой рабочий каталог (`POST /session/launch`) и питается слэш-командами через stdin — ни один шаг не может забрести в дерево чужого проекта.
- **Auto-KV Reset**: когда контекст узла пересекает свой бюджет, он жёстко сбрасывается от последнего Deep Save вместо тихой деградации.
- **Diff-Hash Loop Breaker**: хеширует каждый предлагаемый дифф; повтор хеша внутри шага — автоматический провал (это половина `diffSignature` живого предохранителя 2-Turn Escalation — Away Mode просто делает его автономным).
- **Атомарные WIP-коммиты**: каждый принятый шаг ложится отдельным коммитом, так что ночной крах стоит максимум один шаг.
- **⏸ Pause & Shelve → ▶ Resume**: отложите всю очередь на диск; утром возобновите с последнего чекпоинта.
- **VRAM Yield + Anti-Cheat Safe-Mode**: прежде чем уступать VRAM, узел делает чекпоинт и верифицирует хеш собственного состояния; `yieldOnApps` (игровые лончеры, рендер-задачи) автоматически приостанавливает синтетический ввод + захват — античит видит простаивающий браузер.

### Подтверждение решений, пока вас нет

```sh
# Decisions that would normally need you arrive as notifications:
msmtp -t <<< "$APPROVAL_REQUEST"        # email via local msmtp relay
curl -X POST "$WEBHOOK_URL" -d "$APPROVAL_JSON"   # or any webhook (phone, matrix, etc.)
```

Ничего не выполняется, пока не подтверждено; очередь замирает (Freeze Dispatch) вместо того чтобы угадывать.

### Цикл Saboteur → Audit → Modularize

1. **Saboteur** реплеит вчерашние чекпоинты в песочнице `--network=none` и записывает каждый крах, зависание и тихую деградацию.
2. **Audit**: разберите чеки — каждый уже ≤180 токенов и отредактирован, так что аудит это чтение, а не археологические раскопки.
3. **Modularize**: любой модуль, провалившийся дважды под саботажем, делится до тех пор, пока каждая часть не влезет в потолок ≤350 LOC *и* не переживёт один реплей саботажа начисто. Маленькие файлы — это лечение; потолок его принуждает.

### Одноразовые песочницы для враждебных экспериментов

- **Реплеи Saboteur** идут в контейнере `--network=none` *и* в одноразовом `git worktree` (`git worktree add --detach /tmp/sab-replay HEAD`): реплей получает свой собственный чекаут, а `git worktree remove --force` его уничтожает его — саботированное дерево никогда не касается вашей рабочей копии.
- **PoC-бенчмарки `[!LANG_ADVISOR]`**: решения о языке/библиотеке утверждаются одноразовыми proofs-of-concept в изолированном каталоге `/tmp/truncador-poc-*`; в очередь возвращаются только числа, а в репозиторий никогда не пишется.

---

## Рецепт 4 — Вычислительный Squad из компании друзей и пулинг аренды spot-GPU

**Живой поток приглашений + гейты v0.6.0.** Четверо друзей, четыре машины (плюс время от времени арендованные spot-GPU), один Squad с честным учётом.

### Живо сегодня: чеканьте приглашение, друг присоединяется одной командой

```sh
# Host: mints a base64url token (host URL, node id, fresh ZK keypair, runner secret,
# expiry) and prints the exact join line to send your friend; --stream=<room> adds live step commentary.
npm run invite -- --host=https://your-tailnet:4815 --roles=verifier,observer
# Friend: runs the printed one-liner — zk-challenge → signChallenge → zk-verify
# (timestamped) → POST /nodes register. Expired/tampered tokens parse to null.
node scripts/invite.mjs --join=<TOKEN> --self-url=http://friend-box:4815
```

### Формирование Squad

- Иерархический Squad из 4–6 узлов (ARCHITECTURE.md §12): один Architect (у кого фронтир-подписка), Workhorse/Distiller реплицированы по машинам, один общий Sentinel. Повышение ролей при сбое узла: чистый Distiller повышается до Workhorse на сессию.
- Сигнализация стоит $0: сначала P2P, fallback — Tailscale, Worker последней надеждой.

### Пулинг арендных spot-GPU — делаем заёмное железо безопасным

Арендованные spot-GPU по умолчанию недоверенные. Два механизма их удерживают в рамках:

- **Blind Receipt**: узел-арендатор выполняет шаг и возвращает только отредактированный чек (≤180 токенов, облачный тир) плюс хеш диффа — редактирование снимает ключи, PII и сетевые идентификаторы прежде, чем что-либо пересечёт провод.
- **`idleShutdownMinutes`**: каждый узел в пуле автоматически освобождается после N минут тишины очереди, так что забытый spot-инстанс платит за минуты, а не за ночи. Освобождение — это `DRAINING_NODE` ⏳ Finish & Leave: выполняющийся шаг завершается, ETA с обратным отсчётом публикуется, очередь пересчитывается вокруг него.

### Crash failover Shadow Architect (v0.5.0)

Посреди сессии машина Architect умирает. Резерв принимает управление без единого повторного нажатия клавиши (ARCHITECTURE.md §13):

1. Резерв держит подписанный токен-приглашение `#shadow=`, синхронизируя зашифрованные JSON-дельты <10 KB по 30-секундной аренде heartbeat.
2. Основной замолкает дольше своей аренды → резерв повышает себя сам (**STANDBY_ARMED** авто-возобновление) с последнего синхронизированного чекпоинта.
3. Когда основной возвращается, **PRIMARY_ONLINE_RECLAIM** отдаёт управление обратно с приоритетом; бывший основной дренируется как любая уходящая машина.
4. К v0.5.0 обе стороны создают **ZK-чеки 2-of-2** на каждый диспетчеризованный шаг, так что Squad может доказать, что и где выполнялось — не веря слову ни одного участника.

### Плейбук Hot-Swap Cluster (v0.4.0 Pass 2C)

Поменяйте пир-машину посреди сессии — аппаратный отказ, отзыв spot, апгрейд — не теряя покрытия ролей:

1. **Сдренируйте уходящего.** HMAC-подписанный `POST /nodes` с `{"action":"remove","id":"rig-3060"}` (помощник подписи: `scripts/invite.mjs`). `selectNodeForRole()` пересчитывает очередь сразу — динамические резервы покрывают роль; выполняющиеся шаги завершаются или перенаправляются.
2. **Поднимите замену.** Запустите её раннер, затем присоединяйтесь с начеканенным приглашением: `node scripts/invite.mjs --join=<TOKEN> --self-url=http://new-box:4815` (zk-рукопожатие → регистрация). SSE `event: nodes` подтверждает у каждого наблюдателя.
3. **Подмена идентичности = TOFU-отклонение.** Повторное использование известного id с другим ключом Ed25519 проваливает `POST /nodes` → `400 … Ed25519 key mismatch (TOFU pin)`. Сверьте новый отпечаток вне канала, затем вызовите `unpin(id)` через API реестра или перезапустите раннер за свежими пинами — HTTP-маршрута для unpin не существует по дизайну.
4. **Проверьте и докажите.** `node scripts/doctor.mjs` + подписанный `GET /nodes?probe=0` (роли/слоты, без повторного зонда); `npm run audit:logs` верифицирует связанный след каждой регистрации/удаления/отклонения — запишите head mac вне машины (SECURITY.md).

---

## Рецепт 5 — AI Game Dev + локальный Audio/SFX Worker и кооперативный сервер за `$5`

**Живой инструментарий (v0.4.0) + чертёж v0.3.0.** Отпустите небольшую кооперативную игру со Squad: код остаётся модульным, каждый ассет проходит детерминированный гейт, и единственное арендованное железо — VPS за $5/мес с авторитетными матчами.

### Живо сегодня: tune, bootstrap и lint-гейт Game Dev

```sh
npm run tune --json        # nvidia-smi → VRAM tier → exact llama-server command (--bench measures tok/s)
curl -X POST localhost:4815/project/init -d '{"dir":"~/my-game","engine":"auto"}'   # .gitignore + GDD template + truncador-ai branch
node runner/gamedev-gate.mjs ~/my-game   # modularity / orphan-meta / res-refs / hot-loop GC — also POST /gamedev/check
```

Пресет 🎮 **Game Dev** в попапе (Pro → Hardware Auto-Configure) внедряет те же правила в `[!CONSTRAINTS]`: `gamedev=strict no_per_frame_alloc one_system_per_file`.

### Модульные сущностные скрипты (≤350 LOC каждый)

Игровая логика живёт по одному файлу на сущность/систему — `player.gd`, `enemy_spawner.gd`, `net_sync.gd` — каждый под общерепозиторным потолком 350 LOC, так что Cartographer никогда не помечает монолит, и каждый реплей Saboteur остаётся дешёвым. Файлы Godot `.gd` сканируются как всё остальное.

### Кадровый QA Observer + фаззинг Saboteur

- **Observer** (`[!VISUAL_ASSERT]`): после каждого принятого шага захватывает кадры и проверяет инварианты — игрок на земле, нет клиппинга сквозь стены, HUD отрисован, нет чёрных кадров. Провалившийся ассерт — это отредактированный чек ≤180 токенов, как и на любом другом QA-шаге.
- **Saboteur** реплеит хаос ввода/физики в песочнице `--network=none`: спам клавиш во время загрузки, всплески dt 10×, инъекция потерь пакетов в симуляцию неткода. Офлайн-деградация должна быть *доказана*, а не предполагаться (цикл из Рецепта 3).

### Audio/Asset Worker + детерминированный Sentinel gate

Выделенный узел Audio/Asset Worker рендерит SFX и печёт ассеты; Sentinel gate отклоняет недетерминированный вывод прежде, чем он попадёт в репозиторий. Проверки — чистая математика — без вызовов модели, входы байт-стабильны:

- RMS в пределах −24…−6 dBFS на класс клипов (SFX громче амбиента).
- LUFS-I в пределах ±1 LU от целевого для жанра; true-peak ≤ −1 dBTP.
- Длительность в спеке ±5%; контейнер + кодек `.wav`/`.ogg` сверены.

Повторный рендер, сдвинувший RMS на 0.1 dB, проваливает гейт — значит *генератор* недетерминирован. Чините сид, а не ассет.

### Кооперативный сервер: VPS за $5/мес или эфемерный на матч

Единственная арендуемая часть — лёгкий **детерминированный** авторитетный сервер (tick-locked, seed-verified состояние) на VPS класса droplet за $5/мес. Друзья заходят через Tailscale или напрямую по порту; сервер никогда не держит секретов — семантика Blind Receipt применяется к каждому узлу в пуле. Для матчей поднимайте его эфемерным и сносите, когда последний игрок уходит (по образцу `idleShutdownMinutes`): счёт за часы, а не за месяцы.
