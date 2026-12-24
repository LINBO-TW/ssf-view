# 全股期資金適配總表 — 資金模擬頁

公開展示頁：https://linbo-tw.github.io/ssf-view/

- 資料來源：期交所／證交所／櫃買中心公開端點（與 Scripts/ssf 同一組端點）
- 每日台北 18:45（週一至週五）由 GitHub Actions 自動抓資料、重建 `docs/index.html`
- 頁面上的本金（cap）預設 300,000，僅為輸入值；滑桿可任意調整
- 公式：margin=ceil(結算價×股數×保證金率)；loss=ceil(停損距離×股數+費用)；mr=floor(本金×mc%÷(margin×prep))；rr=floor(min(本金×risk%, pain)÷loss)；適配口數=min(mr,rr)
- 本頁不存放任何個人帳號、自選股或私有設定；只有公開行情衍生欄位
- 重新產生：`node ssf_daily.mjs --cap 300000 --out docs/data.json --html docs/index.html`
