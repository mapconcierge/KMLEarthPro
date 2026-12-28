// テストは、日本の環境にそろえる（画面の言語と測定単位の「システムのデフォルト」は、ブラウザの言語で決まる）
if (typeof navigator !== 'undefined') Object.defineProperty(navigator, 'language', { value: 'ja-JP', configurable: true })
