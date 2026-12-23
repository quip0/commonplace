# Commonplace

A 3D map of the books you have read, joined by subject. It is a small, see-through
macOS app: grey until you touch it, with one colour for each main branch.

It is meant to work like a memory you can look around in. You see what you have
already learned, and where curiosity could take you next.

## What it does

- **Map.** Each dot is a book. Lines join books that share subjects or ideas.
- **Sorting.** Paste a list of titles and Claude files each one under subjects such as
  *Economics › Behavioral economics*. You can move, rename and merge them by hand.
- **StoryGraph sync.** Your to-read list, finished books, dates, ratings and reviews
  come in by themselves. It is one-way: nothing in your StoryGraph account is changed.
- **Reading now.** Books you've started on StoryGraph show as half-filled dots, and are listed
  above your to-read pile. Paused ones and rereads are listed too.
- **Read next.** Suggestions from a book, a subject or something you're curious about,
  including books from your to-read list.
- **Ask.** Questions about your own reading, answered with the books lit up on the map.
- **Path.** The chain of subjects and links between any two books.
- **Timeline.** Play your reading back and watch the map grow.

## What you need

- A Mac. The Liquid Glass look needs macOS 26; without it the window is simply clear.
- [Node.js](https://nodejs.org) 22.12 or later
- Xcode's command line tools, to build the app icon and launcher (`xcode-select --install`)
- [Claude Code](https://claude.com/claude-code), installed and signed in. Sorting, Ask and
  Read next use it, and count towards your Claude usage. The map works without it.

## Install

```sh
git clone https://github.com/quip0/commonplace.git
cd commonplace
npm install
npm start          # try it
npm run app        # or put Commonplace in ~/Applications
```

The app in `~/Applications` runs from this folder, so run `npm run app` again if you
move it.

## StoryGraph

Click the bookmark at the bottom, then **Sign in to StoryGraph**. You sign in on StoryGraph's own page.
Commonplace never reads your password; it keeps the sign-in encrypted with a key in
your Mac's Keychain. After that it syncs when you open or return to the app, at most
every 12 hours, or when you click **Sync now**.

StoryGraph has no public API, so Commonplace reads the same pages you see. If they change:

1. It looks for books by their links instead of the page's layout. It uses what it finds
   only if the totals match, and checks dates and reviews against those it already has.
2. If it can't be sure of a list, it never removes a book because of it.
3. If it can't read the pages at all, the map stays as it was and the app says so. You can
   then use StoryGraph's own export: ask for one under Manage Account, and drop the CSV
   on the window or choose **Use an export file**.

This project isn't connected to or endorsed by StoryGraph.

## Your data

Everything is in `~/Library/Application Support/Commonplace`, mainly `library.json`. A
copy is made before every sync. If you use iCloud Drive, one copy a day also goes to
`Commonplace backups` there, and the last 14 are kept. To restore one, quit the app and
put the copy back as `library.json`.

When you sort, ask or look for what to read next, titles, authors, ratings and reviews
are sent to Claude. If Claude doesn't know a to-read book, it searches the web for its title
and author, once. Your StoryGraph sign-in never is.

## Keys

| Key | Does |
|---|---|
| `/` or `⌘F` | Find |
| `⌘N` | Add books |
| `⌘+` `⌘-` `⌘0` | Zoom in, zoom out, fit |
| `Space` | Play or pause the timeline |
| `Esc` | Close, or go back to the whole map |

## Working on it

```sh
npm test                                         # the tests
node scripts/fake-storygraph.js 4790 newlook     # a stand-in StoryGraph
COMMONPLACE_DATA=/tmp/try COMMONPLACE_STORYGRAPH=http://127.0.0.1:4790 npm start
```

`COMMONPLACE_DATA` uses a separate library, so yours isn't touched. The stand-in's other
modes, such as `signedout`, `busy` and `short`, are listed at the top of its file. Plans
are in [ROADMAP.md](ROADMAP.md).
