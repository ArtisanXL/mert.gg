# Contributing

This is a personal site, so its design, direction and posts stay with its owner. Corrections are very welcome: typos, wrong facts, broken links, accessibility problems and bugs.

You can write in Turkish or English. *Türkçe yazabilirsin.*

## Before you start

- **Typo or broken link:** open a pull request straight away.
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

- Text on the site comes from `content/` and `src/i18n/`. If you change a page in one language, check whether the other needs it too.
- Commands without `--remote` only touch your local database. You never need access to the live one.
- Add a test when you change something in `src/lib/` or `scripts/lib/`.
- Never edit a migration that is already on `main`, add a new one.
- Code, comments and commit messages are in English. Start a commit message with a verb: "Fix the tag link on phones".

## License of your contribution

By contributing you agree that your code is shared under the [MIT License](LICENSE), and your changes to posts under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), like the rest of the project.

Everyone taking part is expected to follow the [Code of Conduct](CODE_OF_CONDUCT.md).
