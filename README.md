# Obsidian Past Quiz / 過去問ランダム出題

[![Release](https://img.shields.io/github/v/release/YOUR_USERNAME/obsidian-past-quiz?display_name=tag&sort=semver)](https://github.com/YOUR_USERNAME/obsidian-past-quiz/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Obsidian](https://img.shields.io/badge/Obsidian-Plugin-purple)](https://obsidian.md)
[![Mobile](https://img.shields.io/badge/Mobile-Supported-brightgreen)](#)

過去問検証テンプレート形式のノートから設問を抽出し、ランダムに出題するObsidianプラグイン。単一/複数正解、選択肢シャッフル、モバイル対応。

An Obsidian plugin that extracts questions from templated notes and quizzes you randomly. Supports single/multiple correct answers, choice shuffling, and mobile devices.

---

## 機能 / Features

- テンプレート形式(`### 設問` → 選択肢 → `##### 答え` → `[!note]`検証)を自動解析
- **単一/複数正解**の両方に対応(`1, 3` / `1・3` / `1と3` / 改行区切り など)
- **選択肢シャッフル**の切替
- **タグ検索**: 指定タグを持つノートを一覧から選択、または全結合で出題(タグは設定で自由に変更可能、frontmatter/インライン両対応)
- 5種類の出題モード: ランダム(未出題優先) / 純ランダム / 未回答のみ / 誤答のみ復習 / 順番通り
- トピック絞込フィルタ
- 進捗バー・正答率・出題済数・誤答数の統計表示
- Obsidianテーマに追従(ライト/ダーク自動)
- **モバイル最適化**(タップターゲット拡大、レスポンシブ)

## インストール / Installation

### 方法1: BRAT経由(推奨)

1. Obsidianに [BRAT](https://github.com/TfTHacker/obsidian42-brat) をインストール
2. コマンドパレット → `BRAT: Add a beta plugin for testing`
3. リポジトリURLを入力: `https://github.com/YOUR_USERNAME/obsidian-past-quiz`
4. 設定 → コミュニティプラグイン → 「過去問ランダム出題」を有効化

### 方法2: 手動インストール

1. [Releases](https://github.com/YOUR_USERNAME/obsidian-past-quiz/releases)から最新版の `main.js` / `manifest.json` / `styles.css` をダウンロード
2. Vaultの `.obsidian/plugins/past-quiz/` フォルダを作成し、3ファイルを配置
3. Obsidianを再起動 → 設定 → コミュニティプラグイン → 有効化

### モバイル(iOS/Android)

Vaultを同期(iCloud / Obsidian Sync / Syncthing など)していれば自動反映されます。設定 → コミュニティプラグイン から有効化してください。

## 使い方 / Usage

### 方法A: タグで探す(推奨)

1. 出題対象のノートに `#problem` タグ(frontmatter または本文の `#problem`)を付ける
2. リボンアイコン「🎓」からビューを開き、上部の「タグで探す」ボタンをクリック
3. 候補ファイル一覧が表示されるので選択、または先頭の「【全ファイル結合】」で全て結合して出題
4. タグは設定タブで自由に変更可能(デフォルト: `problem`)

### 方法B: 現在のファイル

1. mdノートを開いた状態で「現在のファイルで読込」を実行

### 利用可能なコマンド

- `過去問クイズを開く` - ビューを開く
- `タグでファイルを探して出題` - 設定タグでファイルピッカーを開く
- `タグ付きファイルを全て結合して出題` - マッチする全ファイルを結合
- `現在のファイルで再読込`

### 設定

「設定 → コミュニティプラグイン → 過去問ランダム出題」で以下を変更できます:

- **検索対象タグ**: デフォルト `problem`。ノートの分類方針に合わせて自由に変更(例: `quiz` `過去問` など)
- **ビュー起動時に現在のノートを自動読込**: OFFにするとタグ選択画面から開始
- 現在マッチするファイル一覧のプレビュー表示

## テンプレート形式 / Template Format

````markdown
## トピック名(任意)

### 設問文をここに書く

1. 選択肢A
2. 選択肢B
3. 選択肢C
4. 選択肢D

##### 答え

3. **選択肢C**

> [!note] 検証 — 確定(正しい)
> 補足メモや解説をここに書く
````

### 複数正解の書き方(いずれも対応)

```
##### 答え
1, 3. **正解1と正解3**
```

```
##### 答え
1. **正解1**
3. **正解3**
```

```
##### 答え
**2・4**
```

```
##### 答え
1と3
```

## 開発 / Development

このプラグインはビルド不要のプレーンJavaScriptで書かれています。

```bash
git clone https://github.com/YOUR_USERNAME/obsidian-past-quiz.git
cd obsidian-past-quiz
# Vaultの .obsidian/plugins/past-quiz/ にシンボリックリンクを貼るとホットリロードが便利
```

### リリース手順

```bash
npm version patch    # or minor/major
git push --follow-tags
```

タグをpushするとGitHub Actionsが自動でドラフトリリースを作成します。`main.js` / `manifest.json` / `styles.css` の3ファイルが添付されるので、内容を確認して公開してください。

## リポジトリ公開手順 / Publishing to GitHub

```bash
# このフォルダ内で
git init
git add .
git commit -m "Initial commit"

# GitHubで空リポジトリ obsidian-past-quiz を作成後
git branch -M main
git remote add origin https://github.com/YOUR_USERNAME/obsidian-past-quiz.git
git push -u origin main

# 初回リリース
git tag 1.0.0
git push --tags
```

`YOUR_USERNAME` を自分のGitHubユーザー名に置換してください(`package.json` / `README.md` / `manifest.json`)。

## ライセンス / License

[MIT](LICENSE)
