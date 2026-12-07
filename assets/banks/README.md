# Bank logos

Drop official bank logo files here, then run:

```
npm run bank-logos
```

That rebuilds `src/ui/bankLogoAssets.ts`. React Native bundles an image only when it is `require()`d with a fixed path, so the
app does not see a new file until you run the script. A test fails if the two drift apart.

- **Format:** PNG, square, transparent or white background, at least 128×128 px. SVG needs an extra build dependency, so it
  is not supported.
- **Name:** `<bankKey>.png`, using a key from `src/services/bankRegistry.ts`:

  `sbi` `bob` `hdfc` `icici` `axis` `kotak` `pnb` `canara` `union` `boi` `indian` `idbi` `idfc` `yes` `indusind` `federal`
  `bandhan` `uco` `central` `iob` `ippb` `paytm` `au` (and `generic` for the fallback bank icon, if you want one)

A bank with no file shows a coloured initials badge instead, never a broken image. Logos load from the app bundle only,
never from the network, so they work offline.

Only use logo files you are allowed to use. The current files were cut from a grid image the owner supplied (about 80 px each, upscaled); replace any with a sharper official file of the same name and re-run the script.
