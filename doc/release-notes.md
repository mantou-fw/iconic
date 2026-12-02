iconic 0.4.0 adds manual 3D room editing, reusable device and room libraries, project archiving and history previews, pre-export drawing checks, and export/localization fixes.

- Configure 3D room dimensions and edit placed room objects directly in the editor, with undo support for individual room removals.
- Save and reuse device definitions and room templates across projects.
- Archive projects, preview saved versions before restoring, manage history retention, and share immutable image assets across versions to reduce storage writes.
- Review drawing findings before issuing exports, and expose read-only project context plus safe delayed command outcome recovery through MCP.
- Fixed standalone HTML export and MiniPlan issues: rotated 3D items now match Top-view orientation (#32), valid `image/apng` assets embed offline (#33), and room plan details are localized in English, Traditional Chinese and Japanese without translating authored names (#34).

Downloads:

- iconic-0.4.0-arm64.dmg: macOS Apple Silicon.
- iconic-0.4.0-x64.dmg: macOS Intel.
- iconic-0.4.0-x64-Setup.exe: Windows x64 installer.
- iconic-agent-pack-0.4.0.zip: MCP + skill + installer; requires Node.js 22.20+ and npm.
- iconic-web-0.4.0.zip: portable Node.js web server; requires Node.js 22.20+.
- SHA256SUMS.txt: download checksums.

Desktop installers are unsigned / ad-hoc signed and not notarized. Native signing credentials are not configured. See README for installation and MCP/skill setup.

繁體中文：iconic 0.4.0 新增手動 3D 房間設定與物件編輯、可重複使用的設備定義與房間範本、專案封存與歷史版本預覽／保留管理、匯出前圖面檢查，以及 MCP 唯讀專案查詢與延遲指令結果復原。同時修正獨立 HTML 匯出與 MiniPlan 問題：修正旋轉 3D 物件平面圖方向鏡像（#32）、支援內嵌 `image/apng` 圖片（#33），以及完整本地化房間平面圖詳細資訊欄位而不翻譯使用者自訂名稱（#34）。

日本語：iconic 0.4.0 では、3D ルームの手動設定とオブジェクト編集、再利用可能な機器定義とルームテンプレート、プロジェクトのアーカイブと履歴プレビュー／保持管理、エクスポート前の図面チェック、MCP の読み取り専用プロジェクト参照と遅延コマンド結果の安全な復元を追加しました。また、スタンドアロン HTML エクスポートと MiniPlan の不具合を修正し、回転した 3D アイテムの向きを Top ビューと一致させ（#32）、有効な `image/apng` 画像の埋め込みに対応し（#33）、作成者名を翻訳せずにルーム平面図の詳細ラベルを英語・繁体字中国語・日本語でローカライズしました（#34）。
