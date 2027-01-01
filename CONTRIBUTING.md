# Contributing

This is a personal site, so its design, direction and posts stay with its owner. Corrections are very welcome: typos, wrong facts, broken links, accessibility problems and bugs.

You can write in Turkish or English. *Türkçe yazabilirsin.*

## Before you start

- **Mistake in a post or page:** posts aren't in this repository, so open an [issue](https://github.com/ArtisanXL/mert.gg/issues/new/choose) with the address and the correction.
- **Typo or broken link in the code or menus:** open a pull request straight away.
- **Bug:** open an [issue](https://github.com/ArtisanXL/mert.gg/issues/new/choose) with the address of the page and what you saw.
- **Anything bigger:** open an issue first, so you don't spend time on something that doesn't fit.
- **Security problem:** don't open an issue, follow [SECURITY.md](SECURITY.md).

## Make a change

1. Fork the repository and set it up as in the [README](README.md#run-it-locally).
2. Work on a branch.
3. Run the same checks as CI:

   ```sh
   pnpm check
   pnpm test
   pnpm content:import
   pnpm build
   ```

4. Open a pull request that says what a visitor would notice, with a screenshot if the look changes.

## Good to know

- Menus and labels come from `src/i18n/`. If you change one language, check whether the other needs it too. Posts and page text come from the database, and `sample-content/` stands in for them on your computer.
- If a page needs a new field, add it to `sample-content/pages/` in both languages: the types come from there.
- Commands without `--remote` only touch your local database, except `pnpm run deploy`. You never need access to the live one.
- Add a test when you change something in `src/lib/` or `scripts/lib/`.
- Never edit a migration that is already on `main`, add a new one.
- Code, comments and commit messages are in English. Start a commit message with a verb: "Fix the tag link on phones".

## License of your contribution

By contributing you agree that your code is shared under the [MIT License](LICENSE), and corrections to posts under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), like the rest of the project.

Everyone taking part is expected to follow the [Code of Conduct](CODE_OF_CONDUCT.md).
