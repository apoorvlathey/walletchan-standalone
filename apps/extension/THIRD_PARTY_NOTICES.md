# WalletChan Browser Extension — Third-Party Notices

This file records third-party software whose license materially affects the
distributed WalletChan browser extension. Other dependencies retain their own
copyright notices and license terms as provided in their source packages.

## snarkjs and its GPL dependency family

- Component: `snarkjs`
- Version: `0.7.5`
- Copyright: Copyright 2018 0KIMS Association
- Author listed by the package: Jordi Baylina
- Project: <https://github.com/iden3/snarkjs>
- Exact source: <https://github.com/iden3/snarkjs/tree/v0.7.5>
- License: GNU General Public License version 3 (`GPL-3.0`)

WalletChan uses the unmodified npm release of `snarkjs@0.7.5` for local
Groth16 proof generation and verification in its packaged privacy prover.
WalletChan's build bundles that library into the extension; no `snarkjs`
source patch is maintained by WalletChan.

The following GPL-3.0 packages are included through that exact dependency:

| Package               | Version          | Exact package source                                                                                       |
| --------------------- | ---------------- | ---------------------------------------------------------------------------------------------------------- |
| `@iden3/bigarray`     | `0.0.2`          | <https://www.npmjs.com/package/@iden3/bigarray/v/0.0.2>                                                    |
| `@iden3/binfileutils` | `0.0.12`         | <https://www.npmjs.com/package/@iden3/binfileutils/v/0.0.12>                                               |
| `fastfile`            | `0.0.20`         | <https://www.npmjs.com/package/fastfile/v/0.0.20>                                                          |
| `ffjavascript`        | `0.3.0`, `0.3.1` | <https://www.npmjs.com/package/ffjavascript/v/0.3.0>, <https://www.npmjs.com/package/ffjavascript/v/0.3.1> |
| `r1csfile`            | `0.0.48`         | <https://www.npmjs.com/package/r1csfile/v/0.0.48>                                                          |
| `wasmbuilder`         | `0.0.16`         | <https://www.npmjs.com/package/wasmbuilder/v/0.0.16>                                                       |
| `wasmcurves`          | `0.2.2`          | <https://www.npmjs.com/package/wasmcurves/v/0.2.2>                                                         |

These packages identify Jordi Baylina or 0kims as their author. Their upstream
source packages retain the detailed copyright notices for each work.

The complete GNU GPL version 3 text is included in [COPYING](./COPYING) and as
`LICENSE.txt` in every packaged extension build.

## Trezor Connect

- Component: `@trezor/connect-web@10.0.1` and MIT-licensed Trezor thin-client dependencies
- Copyright: Trezor Company s.r.o.
- Exact source: <https://github.com/trezor/trezor-suite/tree/2ee7bd0636889196bab33e6069e2736393a58f3c/packages/connect-web>
- License: MIT
- Local modification: `patches/@trezor__connect-common@10.0.1.patch` binds the Suite approval channel to its current top-level tab and verifies outbound tab URLs.

WalletChan bundles the thin client only in its Chromium background worker.
Trezor Suite is a separate upstream application with its own license and
privacy terms. Firefox contains no Trezor signing transport. The unused
`@trezor/crypto-utils` re-export is excluded by a build guard; its missing
referenced license is not treated as permission to distribute its code.

MIT License

Copyright (c) Trezor Company s.r.o.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## Public reputation datasets

### MetaMask eth-phishing-detect

WalletChan downloads the domain configuration maintained at
https://github.com/MetaMask/eth-phishing-detect at runtime.

Copyright (c) MetaMask and contributors.

The configuration repository is made available under the Don't Be a Dick
Public License, version 1.2 (DBAD). Its license text follows.

WalletChan uses the configuration for phishing warnings, preserves this
attribution, and does not present the data as its own. The extension bundles
and periodically downloads the validated configuration for local checks.
The small hostname matcher adapts the legacy V2 semantics from
`@metamask/phishing-controller@12.6.0` (MIT), with parity tests against that
pinned package. The controller/transport code is not bundled.

### DON'T BE A DICK PUBLIC LICENSE

[Source](https://github.com/philsturgeon/dbad)

> Version 1.2, February 2021
>
> Copyright (C) 2018 kumavis

Everyone is permitted to copy and distribute verbatim or modified copies of
this license document.

> DON'T BE A DICK PUBLIC LICENSE
> TERMS AND CONDITIONS FOR COPYING, DISTRIBUTION AND MODIFICATION

1. Do whatever you like with the original work, just don't be a dick.

   Being a dick includes - but is not limited to - the following instances:

   1a. Outright copyright infringement - Don't just copy the original
   work/works and change the name.
   1b. Selling the unmodified original with no work done what-so-ever, that's
   REALLY being a dick.
   1c. Modifying the original work to contain hidden harmful content. That
   would make you a PROPER dick.

2. If you become rich through modifications, related works/services, or
   supporting the original work, share the love. Only a dick would make loads
   off this work and not buy the original work's creator(s) a pint.

3. Code is provided with no warranty. Using somebody else's code and bitching
   when it goes wrong makes you a DONKEY dick. Fix the problem yourself. A
   non-dick would submit the fix back or submit a
   [bug report](https://www.chiark.greenend.org.uk/~sgtatham/bugs.html).

4. If you use code, calling it your own would make you a ROYAL dick.
   [How to cite a repo](https://academia.stackexchange.com/questions/14010/how-do-you-cite-a-github-repository).
   Alternatively, even just a comment giving attribution to where you found
   the code would be OK.

## DeFiLlama

The directory snapshot is derived from DeFiLlama's public protocol metadata
at https://api.llama.fi/protocols and its curated domain list at
https://github.com/DefiLlama/url-directory (the `master/domains.json` file).
Copyright belongs to the respective data contributors. Responses retain source
URLs; WalletChan does not present upstream listings as its own verification or
as a guarantee of site safety. DeFiLlama's extension documents its use of these
sources at https://github.com/DefiLlama/defillama-extension/tree/prod.

### Hostname matcher upstream MIT notice

MIT License

Copyright (c) 2018 MetaMask

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
