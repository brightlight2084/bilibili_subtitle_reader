# Bilibili Subtitle Reader

A Manifest V3 Chrome extension for reading Bilibili subtitles in a floating panel.

## Install

1. Open `chrome://extensions/`.
2. Enable Developer mode.
3. Click "Load unpacked".
4. Select this folder: `bilibili-subtitle-reader`.
5. Open a Bilibili video page, for example `https://www.bilibili.com/video/BV1bu5d6yEoB?p=2`.

## Features

- Resolves the current video with the Bilibili `x/web-interface/view` API.
- Shows the bound `BV/av`, `p`, `cid`, and part title in the panel so wrong-source issues are visible.
- Loads public subtitle sources from `x/player/v2`.
- Prefers Chinese and AI/auto subtitle sources when multiple sources are available.
- Keeps all subtitle sources in the source dropdown for manual switching.
- Defaults to paragraph mode for faster reading.
- Provides line mode for timestamp-level reading.
- `CN` mode is enabled by default and removes English-only fragments from bilingual subtitles.
- Click a paragraph or line to seek the video.
- Highlights the current subtitle without auto-scrolling by default.
- `F` enables follow mode; manual scrolling turns it off.
- The panel can be dragged by its header and remembers its position.

## Limits

- The extension can only use subtitle sources returned by Bilibili to the current browser session.
- If Bilibili does not return the same AI subtitle shown in the player UI, the extension cannot reconstruct that exact subtitle from the video.
- `CN` cleanup removes English-only fragments. It does not rewrite bad Chinese sentences.
