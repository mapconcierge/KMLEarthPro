# 中継サーバー / Relay server

CORS を許可していないサーバーや、http だけのサーバーにある NetworkLink を読むための、Cloudflare Workers の中継サーバーです（[Issue #28](https://github.com/mapconcierge/KMLEarthPro/issues/28)）。
A Cloudflare Worker that lets KML Earth Pro load NetworkLinks from servers that do not allow CORS or only serve http.

## 配置 / Deploy

```sh
cd proxy
npx wrangler login    # ブラウザで Cloudflare のアカウントを認可 / authorise your Cloudflare account
npx wrangler deploy
```

表示された `https://kmlearthpro-relay.<account>.workers.dev` を、アプリの 設定 ▸ 全般 ▸ 中継サーバーの URL に入れます。
Enter the printed URL in Settings ▸ General ▸ Relay server URL.

## 制限 / Restrictions

- `ALLOWED_ORIGINS`（`wrangler.toml`）のページからだけ使える（ただし、ブラウザー以外は Origin を偽れる） / only the listed pages (non-browser clients can forge the Origin)
- GET・HEAD、http・https の標準ポートだけ。内部ネットワークの宛先は拒否 / GET and HEAD on default ports; private addresses are rejected
- KML・KMZ・画像・音声・モデルだけ、50 MB まで / KML, KMZ, images, audio and models up to 50 MB
- クッキーや認証は中継しない。内容は保存しない / no cookies or credentials; nothing is stored

## ライセンス / License

CC0 1.0
