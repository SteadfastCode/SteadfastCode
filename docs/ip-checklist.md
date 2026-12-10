# IP non-infringement checklist

What I check on every site so nothing on it uses someone else's work without the right to.
Written 2026-12-10 for the tech E&O insurance application. Go through it before launch, and again
when a change adds new words, images, fonts or code. Keep the records in the project's folder in
the client repo (`docs/licenses.md` there), so they go with the code when the client takes it.

## Before the build

- [ ] The client has signed the contract, which says they have the right to use the words, photos
      and logos they give me (`s-yours-4`), and covers a claim over them (`s-yours-5`).
- [ ] Anything they hand over that looks like someone else's work (a stock watermark, another
      company's photos, a logo that isn't theirs, text lifted from another site) gets asked about
      before it goes on the site.

## Fonts

- [ ] Only fonts with a license that allows self-hosting on a website, usually the SIL Open Font
      License (most of Google Fonts). Note each font, its license and where it came from.
- [ ] No fonts copied from another site or from a desktop install without a web license.

## Images and video

- [ ] Each image is the client's own, mine, made for the project, or from a source whose license
      allows commercial use on a website (for example Unsplash or Pexels under their own licenses),
      and the source and license are noted.
- [ ] No images pulled from a Google search, another business's site or social media.
- [ ] AI-generated images: note the tool, and don't prompt for a real person, brand, logo or an
      artist's style by name.

## Code and plugins

- [ ] Every package and plugin is under an open-source license that allows commercial use (MIT,
      BSD, Apache, ISC and the like). Run a license check on the dependencies before launch and
      keep the output.
- [ ] No paid themes, plugins or snippets used without a license for this client's site.
- [ ] Code written with AI coding tools: nothing pasted in from a source whose license doesn't fit.

## Words and names

- [ ] The site's text is the client's, mine, or written for the project; nothing copied from a
      competitor's site.
- [ ] The business name and logo aren't confusingly close to another business's. A quick search of
      the name and the USPTO trademark database when the name is new.
- [ ] Reviews and testimonials are real, from the client's customers, with their permission. Nothing
      invented (the same rule as this site).

## When someone says something infringes

Take it down first, then follow the complaint process (`docs/complaints.md`), and escalate it to
the insurer if they ask for money or mention a lawyer.
