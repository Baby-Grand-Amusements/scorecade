# Releasing

All three packages always carry the same version and are released together. A version that is on npm can never be replaced, only followed by a newer one. So everything that can be checked is checked before that point. Once GitHub is connected, pushing a version tag is all it takes.

## Get a version ready

In a pull request:

1. Set the new version in the three files `packages/*/package.json`.
2. Add a part to `CHANGELOG.md` with that version as its heading.
3. Put it in the address of the plain script, and of the theme, in `packages/scorecade/README.md`, `docs/styling.md` and `examples/plain/index.html`.
4. For the first version that isn't a beta, take the beta note out of the four READMEs.

`pnpm test` fails with a clear message if one of these is missing. Merge it when the checks have passed.

**Which version people get:** `npm install scorecade` gives the version tagged `latest` on npm. Until 0.1.0 that is the newest beta. After it, `latest` is only for finished versions, and a beta is for those who ask for `scorecade@beta`.

## The first release

npm can only connect a package to GitHub once the package exists. So the first release comes from the owner's computer.

You need an account on [npmjs.com](https://www.npmjs.com) with two-factor sign-in, and the free organization called `scorecade`, which holds the two names that start with `@scorecade/`. npm shows the account's email address to everyone, so use one that may be public.

```bash
git switch main && git pull
npm login
pnpm release
```

The last command stops if anything isn't committed or isn't the newest `main`. It also stops if a package would have a file in it that isn't in git, such as a token. It builds the packages, says what it is about to publish, and asks you to type the version. npm then asks for your second factor. If it stops halfway, run it again: it skips what is already there.

## Connect GitHub

Do this right before the second release, because a new connection expires if nothing is published with it within two days. It needs npm 11.15 or newer.

```bash
npm trust github @scorecade/service --file release.yml --repository dills122/scorecade --allow-publish
npm trust github @scorecade/cloudflare --file release.yml --repository dills122/scorecade --allow-publish
npm trust github scorecade --file release.yml --repository dills122/scorecade --allow-publish
```

This lets `.github/workflows/release.yml` in this repository publish new versions, and nothing else. No password or token of npm's is stored on GitHub.

If a package is connected already, npm may refuse a second connection, and one can't be changed. Look up its id, remove it, and then add the new one:

```bash
npm trust list scorecade
npm trust revoke scorecade --id <trust-id>
```

Then, in the settings of each package on npmjs.com, choose to require two-factor sign-in and to refuse tokens. This doesn't affect the connection.

**Who can publish:** everyone who can write to this repository, because they could change that workflow. So give write access only to those who may publish. A rule on GitHub also lets only admins create or move a tag that starts with `v`, so that nobody else releases something by accident.

## Every later release

After the pull request is merged and `main` has passed its checks:

```bash
git switch main && git pull
git tag v0.1.0-beta.2
git push origin v0.1.0-beta.2
```

**This publishes it, and can't be taken back.** GitHub runs every check again, builds the packages, and publishes them on npm. If a check fails, or the tag isn't on `main`, nothing is published. npm takes a few minutes to show a new version after that, even when the run on GitHub is green. Then `npm view scorecade dist-tags` shows what people get.

If it stops halfway, for example because npm was down, run the failed job again. It skips what is already there.

## If a version is bad

Warn those who install it, and release a newer one:

```bash
npm deprecate scorecade@0.1.0-beta.2 "Loses scores in Safari. Use 0.1.0-beta.3."
```
