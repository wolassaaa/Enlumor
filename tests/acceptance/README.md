# 真实模型验收 / Benchmark

用你自己的服务和 key，在一篇**自带测试题**的论文上自动跑完 Surfing 的全部检查，生成网页报告。

## 一键运行（Windows）

双击仓库根目录的 `真实模型验收.cmd`，按提示填接口地址、模型（可留空自动选择）和 API 密钥（输入不显示）。

- 下载文件夹里有 *Attention Is All You Need*（文件名含 `attention` 或 `1706.03762`）时，用它和 `attention-benchmark.json`；
- 否则用内置的测试论文和 `lumen-benchmark.json`。

跑完自动打开 `.cache/acceptance/<时间>/report.html`：每项检查的结果、模型原话、报错码、耗时和截图。报告和历史记录都**不含 API 密钥**。

## 基准 PDF：二维码里装着测试

基准 PDF = 论文 + 末尾一页二维码。二维码和 PDF 内嵌文件 `enlumor-benchmark.json` 是同一份清单（问题、预期答案、哪些检查需要看图），所以**打开这份 PDF 就知道要测什么**。

```sh
# 把任意论文做成基准（会校验二维码能解回清单）
python tests/acceptance/benchmark.py add paper.pdf my-benchmark.json paper-benchmark.pdf   # 加 --qr-only 则只印二维码，不附内嵌清单
# 读出一份基准 PDF 里的清单
python tests/acceptance/benchmark.py read paper-benchmark.pdf
```

清单格式见 `lumen-benchmark.json`：`ask`（提问，`expect` 里用正则写 `all` / `any` / `none`，以及是否要求原文证据、中文回答；可分别为能看图和只读文字的模型写 `vision` / `textOnly` 预期）、`route`（生成切入点）、`guided`（带着读）。

## 命令行

```sh
ENLUMOR_ACCEPTANCE_ENDPOINT=https://api.openai.com/v1 ENLUMOR_ACCEPTANCE_KEY=... \
ENLUMOR_ACCEPTANCE_PDF=paper.pdf ENLUMOR_ACCEPTANCE_MANIFEST=tests/acceptance/attention-benchmark.json \
npm run acceptance
```

`attention-hard-benchmark.json` 是同一篇论文的难题版：需要搜索和多处拼合的细节、表格消融数字、标签只画在图里的图 2、以及一道论文里根本没有答案的题（检查模型会不会编）。它刚好装得进一个二维码（约 2.9 KB），再加题会放不下。

输出上限默认用模型自身的上限（和普通用户一样）；要比较不同上限时设 `ENLUMOR_ACCEPTANCE_MAX_OUTPUT`。

每次的得分追加到 `.cache/acceptance/history.jsonl`，报告里会列出同一基准最近几次的得分，方便比较不同模型和版本。

## 批量运行（多套题 + App 内测试模式）

会调用真实模型、要花钱，跑之前先确认。

```powershell
scripts/acceptance/set-acceptance-key.ps1   # 一次：接口地址、模型、密钥存进 Windows 用户环境变量
scripts/acceptance/run-acceptance.ps1       # 默认跑 lumen、attention、attention-hard，再跑 App 内测试模式
scripts/acceptance/run-acceptance.ps1 -Benchmarks lumen -SkipInApp
```

### 成绩表（C2）

```powershell
scripts/acceptance/run-acceptance.ps1 -Thinking default,off -Repeat 3 -SkipInApp   # 3 套题 × 2 档 × 3 次 = 18 次运行
node scripts/acceptance/scorecard.mjs --out .cache/acceptance/scorecard.md
```

`scorecard.mjs` 只读 `history.jsonl` 里的分数，取最近一次运行的提交（或 `--commit <前缀>`），按题集和思考档位分组，给出每道题几次里过了几次。同一提交上有带未提交改动的运行时拒绝出表，除非加 `--allow-dirty`。题数不含每次都做的"连接"和"准备全文"两步；计划里的"28 题"是 22 道题加上三套题各两步准备。

基准 PDF 放在 `.cache/benchmarks/`（不进版本库，因为里面有别人的论文）：每套题要 `<名字>-benchmark.pdf`，App 内测试模式还要 `<名字>-qr-only.pdf`，都用上面的 `benchmark.py add` 生成。App 内测试模式的用例是 `in-app-real.spec.ts`，只有设了 `ENLUMOR_INAPP=1` 才会跑，所以单独 `npm run acceptance` 不会多花钱。
