# Changelog

All notable changes to **CasperWalletCore** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased] — Ledger and software signing parity

**Release with the app update.** New error message key `'errors:fallback-deploy-mismatch'`.

### Added

- `FallbackDeployMismatchError` (`CasperTransactionsError`, type `'signature'`, `field` names
  the first difference). The Ledger service throws it from `getSignedTransaction` when the
  fallback Deploy does not match the TransactionV1, before the device is asked to sign. The check
  reads the signed bytes, not the `Transaction` wrapper's copied fields. A transaction or fallback
  whose hashes do not match its body fails as `'hash'`; a session or payment setting more than one
  variant fails as `'target'` or `'payment'`; a V1 scheduled for later fails as `'scheduling'`, and
  a stored V1 not on VM1 as `'target'`. A Deploy cannot pin a protocol major, so pass a fallback
  only when the contract version alone resolves to the same contract.
- `getNftTransferEntryPoint(standard)`: `transfer_from` for CEP-95, else `transfer`.
- `ICasperLedgerServiceOptions.onCallbackError(e)`: receives what a `supportsTransactionV1Cb`
  threw or rejected with. Signing no longer leaves that rejection unhandled; the signature is
  returned either way, even if `onCallbackError` itself throws.

### Changed

- The CSPR, CEP-18, NFT and auction builders give the transaction and the fallback Deploy the
  same `gasPrice` and the same timestamp (one is generated when none is passed), on every API
  version.
- A CSPR memo must be a decimal u64; anything else is refused before building. Memo `"0"` is
  transfer id 0 on both forms (the TransactionV1 dropped it before).
- The auction builder adds `new_validator` only for `REDELEGATE`, and refuses a redelegate
  without one on every API version.
- Ledger: an account index must be an integer in [0, 2^31) (`InvalidIndex` otherwise);
  `signMessage` checks the device key at the index like `signTransaction` (`MsgSignatureFailed`
  on a mismatch), so it now needs `account.publicKey`, and both compare keys case-insensitively; the app major is read from the
  whole first version segment, so `10.x` apps take the TransactionV1 path; a signature that is
  not 64 bytes (65 with the V byte) fails; `getSignedTransaction` verifies the signed
  transaction and fails with `SignatureFailed` if it does not verify (the event's `error` names
  the cause), leaving no approval on the transaction it was given.

## [Unreleased] — Hardening: unknown amounts, unknown networks, digest and date input

### Added

- `isAmountUnknown` on the CEP-18, AUCTION and CSPR_MARKET signing-request actions. When true,
  `amount`, `decimalAmount` and `formattedDecimalAmount` are `'N/A'` and `fiatAmount` is `''`:
  show no amount for the action. An auction entry point that moves no CSPR (`activate_bid`,
  `change_bid_public_key`, `add_reservations`, `cancel_reservations`) has a known amount of `'0'`
  and no fiat value.
- `getCasperSdkChainName(network)`: the SDK chain name of a `CasperNetwork`; throws on an
  unknown one.

### Changed

- A CEP-18 or CSPR.market call with no `amount` (or a CSPR.market `amount` that is not an
  unsigned integer) no longer shows `'0'`.
- The CSPR, CEP-18, NFT and auction transaction builders and the DEX build methods throw on a
  `network` that is not a `CasperNetwork` instead of building a mainnet transaction. The
  repositories report it as `CasperTransactionsError` / `DexError`, before any node request.
- `signDigest` and the EIP-712 digest-signing utils refuse anything but 32 bytes of hex
  (optionally `0x`-prefixed) with an `EIP712Error` (`INVALID_PARAMS`).
- EIP-712 `validAfter` is read as seconds at any magnitude, like `sigDeadline` and
  `expiration`.
- A token whose API `decimals` are not an integer in [0, 18] shows its raw balance and no fiat
  value, keeps the API `decimals`, and no longer fails `getTokens`. Sending it stays refused by
  the on-chain decimals check.
- `useTokenBalances` (and so the swap and wrap hooks) formats a CEP-18 balance as the token's
  `decimalBalance`, so it matches the token list, including the raw balance for untrusted
  `decimals`. `useSwapTokens` and swap quotes scale amounts by the same rule, so such a token's
  amounts are raw units; building its swap stays refused by the on-chain decimals check.

## [Unreleased] — On-chain CEP-18 decimals

**Release with the app update.** Two new error message keys,
`errors:token-decimals-mismatch` and `errors:unverified-token-decimals`: add both to your message
map.

### Added

- `TransferDecimalsError` (`sendTokenTransfer`) and `SwapDecimalsError`
  (`buildApprovalTransaction`, `buildSwapTransaction`), each with a `Cep18DecimalsReason`
  (`decimalsMismatch` or `unverifiedDecimals`), raised before signing.
- `IBuildApprovalParams.decimals`: pass the token's `decimals` to have the approval checked.

### Changed

- A CEP-18 send is scaled with the token contract's on-chain `decimals`. A send, swap or checked
  approval is refused when they differ from the API's or cannot be read. An unreachable node
  fails it with the usual `CasperTransactionsError` or `DexError`.
- `buildSwapTransaction` refuses a CSPR leg whose `decimals` are not `CSPR_COIN.decimals`.
- The swap flow builds the swap once before it signs a required approval. A swap the repository
  refuses ends the flow with `{ type: 'failed', leg: 'approval' }` and nothing signed.

## [Unreleased] — Account authority: custom payment, Caller entry points, WASM spending limit

**Release with the app update.** Two new error message keys, `errors:caller-entry-point` and
`errors:unverified-entry-point`: add both to your message map. A CEP-18 or NFT send, or a DEX
approval, now fails with `unverifiedEntryPoint` when the node's answer does not show the target
entry point's type. An unreachable node (no response or an HTTP error status) fails it with the
usual `CasperTransactionsError` or `DexError`; show your network error for those.

### Added

- `ITxSignatureRequest.accountAuthority`: why code in the request runs with the signer's
  authority. `'customPayment'`, `'callerEntryPoint'` (the called entry point is `Caller`, or
  `Session` in 1.x), `'unverifiedEntryPoint'` (its type could not be read, or is not one the
  wallet knows), or `'upgradableTarget'` (the package's owner can still change what the call runs:
  no version pinned, or a version that could resolve to another key, unless the package is
  locked). Session WASM is not listed; it always runs with the account's authority. The action
  card is unchanged. Show a warning for any entry.
- `ITxSignatureRequestWasmAction.spendingLimit`: the most CSPR session WASM may spend from the
  main purse. `null` under custom payment.
- `TransferEntryPointError` (`sendTokenTransfer`, `sendNftTransfer`) and `ApprovalEntryPointError`
  (`buildApprovalTransaction`, `buildRevokeApprovalTransaction`), each with `reason`, raised
  before signing.
- `TxSignatureRequestRepository` takes an optional trailing `ILogger`; `setupSigningRepositories`
  passes its `log`. Entry point reads that fail for a reason other than the network are reported
  through it.

### Changed

- A CEP-95 transfer's fallback Deploy calls `transfer_from`, like the TransactionV1.
- CEP-18 and NFT sends and DEX approvals and revokes check the token package before building and
  pin the version they checked: version and protocol major in the TransactionV1, version in the
  fallback Deploy. A package upgraded in between cannot swap in other code. A Deploy carries no
  protocol major, so when the owner could still redirect its version (another major holds the same
  version number, or it is not the network's current major) the send leaves out the fallback
  Deploy, and an old Ledger app gets `TransactionForOldAppVersion`; on a 1.x network the send,
  and a DEX approval built as a Deploy, fails with `unverifiedEntryPoint`.
- Only `Called`, `Factory` and `Contract` entry points pass the check; any other type is
  `unverifiedEntryPoint`. CEP-18 transfers are
  now built by core, not by `casper-js-sdk`'s `makeCep18Transfer*`; without a pinned version the
  output is the same.
- The entry point check also reads packages stored as addressable entities (`package-…` and
  `entity-contract-…`), so sends keep working if a network enables them. A contract name or
  package name target on such a network still reports `unverifiedEntryPoint` on the signing
  request.
- The entry point check reads each contract version's record once per repository instance and
  network, then from memory; the package is still read on every send and signing request.
- A call pinned to the package's latest version keeps its CEP-18 or NFT card on the signing
  request (`targetIsLatestPackageVersion`, read from the node); a DEX approval is a CEP-18 call. A
  pinned older version, one that cannot be read, or a version-only pin the owner could redirect
  still shows as an unknown contract call.

### Fixed

- Signing requests now read the node with the `rpcOptions` given to `setupRepositories`.
  Previously they ignored them, so on React Native the CSPR.cloud node answered 401 and the
  request lost the sender's on-chain account (associated keys, signatures collected). No
  consumer change. `ICasperRpcOptions.referrerMode` accepts a new value, `'none'`.

## [Unreleased] — Payment display: pricing modes and custom payment

**Release with the app update.** `formattedPaymentAmount` is now `'N/A'` for Fixed, Prepaid and
unknown payments, so an app that appends ` CSPR` to it shows "N/A CSPR". With a known amount the
three payment strings now hold the maximum fee (`gasLimit × gasPriceMultiplier`), not the gas limit.
Render the fee from `payment.kind`.

### Added

- `ITxSignatureRequest` gains `payment`: a known CSPR amount (`kind: 'amount'`, with its gas
  price tolerance), Fixed pricing (`kind: 'fixed'`, gas price tolerance and additional
  computation factor, no amount), Prepaid pricing (`kind: 'prepaid'`, receipt hash) or an unknown
  amount (`kind: 'unknown'`; `reason: 'customPayment'` for a Deploy with payment code or a
  TransactionV1 with `standard_payment: false`, `'unreadableAmount'` otherwise). Render the fee
  from `payment.kind`.
- In the `amount` payment, `amount`, `decimalAmount`, `formattedDecimalAmount` and `fiatAmount`
  are the maximum fee, the most the signature authorises: `gasLimit × gasPriceMultiplier`.
  `gasPriceMultiplier` is the gas price tolerance, or 1 for a TransactionV1 native transfer, which
  pays a flat cost. `gasLimit` is the limit in motes at gas price 1; the node charges it at the era
  gas price, which can rise up to the tolerance.

### Changed

- With a known amount, `paymentAmount`, `formattedPaymentAmount` and `fiatPaymentAmount` are the
  maximum fee (`payment.amount`, `formattedDecimalAmount` and `fiatAmount`); they were the gas
  limit, which understates the fee whenever the gas price tolerance is above 1.
- Without a known amount, `paymentAmount` and `formattedPaymentAmount` are `'N/A'` (the latter
  was `'0'`) and `fiatPaymentAmount` is `''`. A Fixed or Prepaid request with a fiat rate no longer
  throws. `paymentAmount` is now also `'N/A'` for inputs that used to give a number: a native
  transfer on a chain other than `casper` and `casper-test`, a TransactionV1 with `standard_payment: false`, a gas price
  tolerance below 1, and a custom-payment Deploy with an `amount` argument. Do no arithmetic on
  `paymentAmount` without checking `payment.kind`.
- A gas price tolerance below 1 (a TransactionV1 `gas_price_tolerance` or a Deploy header
  `gas_price` of `0`) has no known amount (`reason: 'unreadableAmount'`), instead of a `0` maximum.
- A Deploy with custom payment (payment code or a stored-contract payment) and a TransactionV1
  with `standard_payment: false`, native transfers included, have no known amount
  (`reason: 'customPayment'`), even with an `amount` argument: the node charges what the payment
  code deposits. A TransactionV1 with `standard_payment: false` showed its `payment_amount`.
- A Deploy's standard payment is read exactly from its `amount` argument, also above 2^53 motes;
  a missing or non-U512 `amount` is unknown, not `0`.
- A native CSPR transfer with standard payment on chain `casper` or `casper-test` is charged the network
  transfer cost (`NATIVE_TRANSFER_GAS_LIMIT`, 0.1 CSPR), not the payment it states: the node
  charges that cost instead. A TransactionV1 transfer pays it flat, so its maximum fee is
  `gasLimit` whatever its gas price tolerance; a Deploy transfer pays it at the gas price, so its
  maximum is `gasLimit × gasPriceTolerance`. On any other chain name, aliases such as `mainnet`
  or `x:casper` included, it has no known amount (`reason: 'unreadableAmount'`).
- A TransactionV1 PaymentLimited amount of `0` is a known `'0'` (it was `'N/A'`).
- `prepareSignatureRequest` rejects with `InvalidTransactionJsonError` (`reason:
'ambiguousVariant'`) a Deploy whose session or payment JSON sets more than one variant (for
  example `ModuleBytes` and `Transfer`), a TransactionV1 whose pricing mode sets more than one (for
  example `PaymentLimited` and `Fixed`; it showed the PaymentLimited amount, or `'N/A'` when that
  was 0 or absent), and a TransactionV1 whose stored target sets more than one of `ByHash`,
  `ByName`, `ByPackageHash` and `ByPackageName`. The SDK showed such a transaction as the variant it
  reads first, which can differ from the one that is signed: a wasm Deploy appeared as a native
  transfer with a 0.1 CSPR fee, a PaymentLimited fee was hidden as N/A, and a call to one contract
  appeared as a call to a known token, auction or market package. `message` is unchanged.
- `InvalidTransactionJsonError` gains `reason: 'malformed' | 'ambiguousVariant'`
  (`InvalidTransactionJsonReason`), set by an optional second constructor argument that defaults to
  `'malformed'`.
- `prepareSignatureRequest` rejects transaction JSON the SDK cannot parse with
  `InvalidTransactionJsonError` (`reason: 'malformed'`); it was a generic `TxSignatureRequestError`.

## [Unreleased] — Native and system-contract actions: auction arguments, reservations, Burn, hash-only classification

**Release with the app update.** Reservation lists, the native Burn amount, the named key a call
targets and the auction card's leftover arguments exist only in the new fields below. An app that
bumps core without rendering `reservations` and `args` on the auction card, and `burn` and
`namedKey` on the unknown-contract card, shows no reservation list and shows Burn as raw
arguments.

### Added

- `ITxSignatureRequestAuctionAction` gains `args` (arguments the card does not show elsewhere,
  such as `delegator`, `delegation_rate`, or an unexpected `new_validator` on `delegate`) and
  `reservations` (each delegator with its validator and delegation rate for `add_reservations`
  and `cancel_reservations`; null otherwise).
- `ITxSignatureRequestUnknownContractAction` gains `burn` (a native Burn's CSPR amount and source
  purse; null otherwise), `namedKey` (the named key a call targets by name; null otherwise) and
  `nativeEntryPoint` (the native entry point's name; null for a contract call). Tell a native
  action from a contract entry point of the same name by `nativeEntryPoint`, not `entryPoint`.

### Changed

- Auction, Associated Key Manager and CSPR.market calls are recognised only by contract hash or
  package hash. A call that targets a contract by name or package name is an unknown contract
  call whose `contractName` is `named key: <name>`.
- Each auction entry point reads its own arguments. `delegate` shows `validator` even when a
  `new_validator` argument is present. `add_bid` and `withdraw_bid` show `public_key` as
  `toValidator`. `change_bid_public_key` shows the old key as `fromValidator` and the new key as
  `toValidator`. `add_reservations` has `toValidator: null`; each reservation names its validator.
- An auction call with a missing or mistyped argument, an unreadable reservation list, or an
  entry point the auction card does not know is shown as an unknown contract call that lists
  every argument.
- An unknown-contract card for a native entry point (such as `Burn`) carries the entry point's
  name in `entryPoint`; it was `''`. A contract call to the auction by hash shows its entry point
  name; it was `Custom`.

## [Unreleased] — WASM proxy approval card: attached value, separate arguments, strict recognition

**Release with the app update.** A proxy call's outer arguments and attached CSPR exist only in
the new fields below. An app that bumps core without rendering `proxyArgs` and
`formattedAttachedValue` shows them nowhere.

### Added

- `ITxSignatureRequestWasmProxyAction` gains `proxyArgs` (signed session arguments other than
  the proxy's own; not passed to the target entry point) and `attachedValue`, `attachedValueDecimal`,
  `formattedAttachedValue`, `attachedValueFiat` (CSPR the proxy attaches; null when absent).

### Changed

- `args` on the proxy card holds only the arguments passed to the target entry point. Outer
  arguments with the same name no longer appear in it.
- A session is a proxy call only when the API's answer names the session's module hash. Any
  other answer, an empty one, or an error shows the request as plain WASM.
- A proxy session whose target package arg is not a 32-byte `ByteArray`, whose `package_hash`
  and `contract_package_hash` differ, whose embedded
  arguments do not re-serialise to their exact bytes or carry a URef at any depth, whose `args`
  is not a byte list, or whose `attached_value` is not U512 is shown as plain WASM.

### Fixed

- A map argument on any contract-call card, and a CSPR.market `tokens` map, now lists an entry
  keyed `"__proto__"`; it was dropped before.

## [Unreleased] — NFT approval card: parties and token per standard

**Release with the app update.** CEP-95 calls now reach the NFT card, and that card's leftover
arguments and owner exist only in the new fields below. An app that bumps core without rendering
`args`, `ownerKey` and `ownerAccountInfo` on the NFT card shows those arguments nowhere.

### Added

- `ITxSignatureRequestNFTAction` gains `ownerKey`, `ownerKeyType`, `ownerAccountInfo` (the account
  the token moves from, or null), `args` (arguments the card does not show elsewhere) and
  `isTokenUnknown`. Render `args` and the owner on the NFT card.
- CEP-95 (`ContractTypeId.CEP95NFT`) `transfer_from`, `safe_transfer_from`, `approve` and
  `set_approval_for_all` are NFT actions in the signing path. Deploy history is unchanged.

### Changed

- NFT recipient, owner and token are read from the argument the contract's standard and entry
  point define. Look-alike arguments (`recipient`, `token_ids`, …) no longer override them and
  appear in `args` instead.
- An NFT request whose token is missing, ambiguous, mistyped or not displayable is returned as an
  unknown contract call, so `isTokenUnknown` is never `true` on a signing request.
- `collectionHash`, `collectionName` and token links on the NFT signing card come from the called
  package, not from a `collection` argument.
- `getContractNftUrl` percent-encodes the token id.
- NFT metadata values over 10,000 characters are cut to that length plus `…` and are never used as
  a preview URL.

## [2.1.0] - 2026-11-02 — EIP-712: Permit2 and a stricter signing screen

The approval screen now shows exactly what is hashed, and typed data it cannot show faithfully
is rejected with `EIP712Error` before a digest exists.

### Added

- EIP-712: nested structs and one-dimensional arrays (`T[]`, `T[N]`), so all six Permit2 types
  sign. Limits: nesting 4 levels, arrays 64 entries, 256 message rows.
- `IEIP712DisplayRow` gains optional `path`, `depth`, `token` and `isAmount`, set on every row the
  library builds. Nested rows are labelled `Permitted #1 › Token`. When `isAmount` is `true`,
  render `displayValue` (`7.5 WCSPR`, `Unlimited`), not `value`.
- `IContractPackage.hasDecimals`: `false` when the API sent no valid decimals and `decimals` is a
  placeholder `0`.
- Exports: `validateTypedDataEIP712` (the check every digest path runs),
  `resolveTypedDataEIP712Network`, `parseEip712Number`, `formatEip712TokenAmount`.

### Changed

What a dApp must now send; everything else fails with `INVALID_PARAMS` unless noted.

- Numbers: `bigint`, safe integer, decimal string (`'1000'`), `0x` hex, or a 64-character hex
  word without `0x`. A 64-digit string not starting with `0` is ambiguous and rejected; negative
  and out-of-range values are rejected.
- Values must match their type: `bool` a boolean, `string` a string, `address` 20 or 33 bytes,
  `bytes32` 32 bytes, `bytes` a hex string. Missing and `null` fields are rejected.
- Types: struct references and `T[]`/`T[N]` of supported types only. `T[][]`, recursive types,
  `bytes1`–`bytes31` and other unknown types fail with `UNSUPPORTED_TYPE`; duplicate fields,
  non-identifier names, names shadowing a primitive and malformed `types` entries with
  `INVALID_PARAMS`.
- Domain: all four Casper fields, with `chain_name` one of `casper`, `casper-test`, `dev-net`,
  `integration-test`, optionally prefixed `casper:`. `types.EIP712Domain` and
  `options.domainTypes` must be omitted or equal `CASPER_DOMAIN_TYPES` (`DOMAIN_TYPES_REQUIRED`).
- `buildDisplayModel` and `recoverSigner` validate first and throw what `computeDigest` throws.
- Display:
  - A CEP-18 amount shows token units and symbol: a nested amount with its sibling `token`; a
    top-level `amount`/`value` with the domain token in `Permit`, `TransferWithAuthorization` and
    `ReceiveWithAuthorization` only.
  - `Unlimited` at the maximum of a `uint` of 160 bits or wider.
  - `sigDeadline` and `expiration` are dates read as seconds; `expiration` 0 shows `0`.
  - `deadline` or `validBefore` of 1e12 or more shows the raw number, not a guessed date.
  - `No expiry` at the maximum of a `uint` of 48 bits or wider.
- `enrichment.contractPackage` is `ok` only when every lookup returned data and every paired
  token has a symbol and decimals; otherwise `partial` or `failed`. A request from
  `prepareSignatureRequest` always has a `network`.

### Fixed

- EIP-712: a decimal string was hashed as hex (`'1000'` as 4096) while the screen showed 1000.
- EIP-712: a duplicate field name let the screen show one value while another was hashed.
- EIP-712: a `chain_name` such as `'evil:casper'` was accepted and labelled as mainnet.
- EIP-712: a `primaryType` such as `'constructor'` threw a raw `TypeError`.
- CEP-18 transaction signing: a token with no valid decimals no longer shows the raw amount as
  whole tokens of its symbol.

### Deprecated

- `IPrepareEIP712SignatureRequestParams.network` is ignored; the network comes from
  `domain.chain_name`.
- `validateNoUnknownMessageFields`: use `validateTypedDataEIP712` with `rejectUnknownFields`,
  which also checks nested structs.

## [2.0.0] - 2026-09-21 — Swap / DEX, shared transactions and Ledger

### Added

**Swap / DEX** — `domain/swap`, `domain/dex`, `repositories/swap` (trade API: token list, quotes)
and `DexContractRepository` (allowance reads; approval, revoke, swap, wrap and unwrap builders),
wired into `setupRepositories()` as `swapRepository` and `dexContractRepository`.
`setupRepositories` / `setupSigningRepositories` accept `dexConfig`; `setupDataRepositories`
accepts `tradeApiByNetworkUrl` and `wrappedCsprContractPackageHash`.

- `IDexConfig.expectedProxyWasmSha256` (optional, **strongly recommended**) — hex sha256 of
  `proxy_caller.wasm`, verified before the build. The bytes run as session code in the caller's
  account context with access to their main purse, and the UI shows only "ModuleBytes". The
  library pins no value: the binary is a per-deployment artifact.
- `buildSwapTransaction` validates the quoted route, `slippage` and `deadline` before encoding,
  and derives the on-chain deadline from chain time, not the device clock.
- `getAllowance` rejects with a `DexError` on RPC failure, so `''` means only "no allowance entry
  for this spender". `DexContractRepository` refuses an empty contract package hash.

**Flow layer** — `domain/flows` and `src/data/flows` (root-exported): `createSwapFlowRunner` /
`createWrapFlowRunner` run approve → settle → swap → settle and publish it as a hot, replayed
`events$`. Unsubscribing never cancels a running flow — only `handle.cancel()` does — and
`runner.getActive(id)` reattaches a remounted surface. A runner is bound to one account
(`readonly publicKey`); rebuild both when the active account changes.

- `IStartSwapFlowParams.pendingApproval` (optional) — an approval this trade already submitted.
  The flow waits on it instead of paying for a second one; ignored once the allowance is on chain.
- `ITransactionStatusRepository` (`transactionStatusRepository`) polls node RPC until a submitted
  transaction executes, separating a `TransactionTimeoutError` from an executed outcome with
  `status: 'failure'`.
- `ITransactionOutcome`, `ISwapFlowResult` and `IWrapFlowResult` are discriminated unions. On the
  success arm `outcome` is absent when `awaitSettlement` was `false` — read it, not `status`, to
  tell submitted from settled.

**Casper transactions and signing** — `domain/casperTransactions` (`ICasperSigner`,
`ICasperTransactionsRepository`, `CasperTransactionsError`) and `CasperTransactionsRepository`,
which owns RPC client construction, node-time drift correction and API-version detection, and
submits `putTransaction` (node 2.x) or the legacy `putDeploy` (node 1.x).

- Composed path: `sendTokenTransfer`, `sendNftTransfer`, `sendDelegation`, `sendDexTransaction`.
  Granular path: `signTransaction` / `sendSignedTransaction`.
- `createPrivateKeySigner` (`src/data/signers`) verifies the key pair before signing, raising
  `KeyPairMismatchError` — a mismatched pair would otherwise sign under the wrong curve and be
  rejected by the node after payment.
- Pure builders, root-exported: `buildCsprTransferTransactions`,
  `buildCep18TransferTransactions`, `buildNftTransferTransactions`,
  `buildAuctionManagerTransactions`, `AuctionManagerEntryPointMap` — each returns the
  `{transaction, fallbackDeploy}` pair.
- `isValidCasperPublicKey`, `createCasperMessageBytes`, `isTransactionSignedBy`,
  `getPrivateKeyHexFromSecretKey`.
- `setup*` accepts `rpcOptions` (`handlerType`, `referrerMode`, `authorizationHeader`). Defaults
  stay browser-safe (`fetch` + `fetch-referrer`); mobile passes
  `{ handlerType: 'axios', referrerMode: 'referer-header' }`.

**Ledger** — `domain/ledger` and `CasperLedgerService` (root-exported), one device class for both
Web HID/USB and React Native BLE. Transport creation, availability checks,
pairing-invalidation classification, session restore and the Casper app object are injected, so
`@zondax/ledger-casper` and `@ledgerhq/hw-transport` stay out of the import graph — both are
**optional peer dependencies**. Adds `rxjs` as a dependency.

- `createLedgerSigner` presents the service as an `ICasperSigner`, so hardware and software keys
  drive the same send paths.
- `ledgerEvents$` and `connected$`, alongside `subscribeToLedgerEventStatus`. `connected$` also
  moves on statuses the event stream reports as something else — a locked device arrives as
  `DeviceLocked` — so mirroring the stream leaves a stale `true`.
- `ILedgerTransport.observeState` (optional) with `LedgerDeviceState` / `LedgerDeviceStatus` — a
  transport that can report device state pushes it instead of being polled. Implementing it
  commits the adapter to emitting state changes unprompted for as long as it has a subscriber; an
  adapter that cannot guarantee that should leave the member off.
- `LEDGER_SUBMIT_OUTCOME_STATUSES` / `ledgerEventAnswersSubmit` — the six statuses that answer for
  a submit, so a client never re-issues one the device already signed. `LEDGER_ERROR_STATUSES`
  cannot serve: it also holds interruptions.
- `createLedgerSubmitResume` — whether an outstanding submit may be re-issued once the device
  comes back. The submit boundary stays the caller's.
- `isLedgerSignatureCancelled` / `LEDGER_CANCELLATION_STATUSES` — the default
  `isCancellationError` for both flows. `LedgerError` carries its `ledgerEvent`.

**React layer** — `casper-wallet-core/src/react`, deep-imported and free of `casper-js-sdk`.
`react` and `@tanstack/react-query` are optional peers. See `docs/swap-react-integration.md`.

- `useReviewSwap` / `useReviewWrap` subscribe to the flow runners instead of owning the
  sign/submit/settle sequence; both return `ledgerEvent`.
- `useSwapTokens` returns `quotedTrade` — tokens, route and quote type read off one quote.
  `useReviewSwap` takes it as one `trade` bundle, so an amount can never be paired with a previous
  quote's bound.

**Errors** — `DomainError` (`domain/common`) is the base every domain error now extends, keeping
the originating error on a non-enumerable `sourceError`.

- `getNodeErrorDetails` walks the `sourceError` chain for node-provided detail (`message`,
  JSON-RPC `code`, `statusCode`, `data`), or returns `null`.
- `CORE_ERROR_MESSAGE_KEYS` / `CoreErrorMessageKey` — the exhaustive catalogue of i18n keys core
  can put in an error `message`. Core ships no copy; an incomplete consumer map is a compile error.

**Utils** — `amounts`, `swap` and `decimal` in the barrel.
`calculateMinAmountWithSlippage` / `calculateMaxAmountWithSlippage` throw on an out-of-range
slippage. `getTransactionErrorMessage` renders a `LedgerError` as its device status.

### Changed

- **BREAKING — `IBuiltDexTransaction` is a discriminated union.** Narrow with
  `'transaction' in built` instead of asserting `deploy ?? transaction!`.
- **BREAKING — `useCsprFeeValidation`'s parameters are a union of its two modes.** Supplying
  neither no longer compiles.
- **BREAKING — three domain fields renamed to camelCase**; the old names will not compile:
  - `INft.owner_reverse_lookup_mode` → `ownerReverseLookupMode`
  - `IAppMarketingEvent.image_url` → `imageUrl`
  - `IOnRampCurrencyItem.type_id` → `typeId`
- **`getBlockchainAmount` truncates (`ROUND_DOWN`) instead of rounding half-up**, so it can never
  return more base units than the caller typed. `('1.9999999995', 9)` → `'1999999999'` (was
  `'2000000000'`); `('0.0000000005', 9)` → `'0'` (was `'1'`). Wallet-wide: it affects transfer and
  payment amounts, not only swap.
- **`formatFiatBalance` tests the one-cent floor against the actual amount, not the rounded one.**
  At the default `decimals = 2`, `[0.005, 0.01)` renders `<$0.01` instead of `$0.01` — wallet-wide,
  through `formatFiatAmount`, `getCep18FiatAmount` and `getCsprFiatAmount`. `getFiatAmount` passes
  `decimals: 4` and is unaffected.
- **`getDecimalTokenBalance` is exact at any size.** `('123456789012345678901234', 9)` →
  `'123456789012345.678901234'` (was `'123456789012345.6789'`). Backs `Cep18TokenDto.decimalBalance`
  and every deploy DTO's `decimalAmount`. Reachable for an 18-decimal CEP-18 token.
- **`casper-js-sdk` moves to `5.1.1`**, still an exact pin — consuming apps must pin the same
  version, or transaction bytes come off two different builders.
- **`checkAppInfo()` names a locked device.** `0x5515` → `DeviceLocked`, an unclassified status
  word → `ErrorOpeningDevice`, a non-Casper app → `CasperAppNotLoaded`, no connection →
  `Disconnected`. `WaitingResponseFromDevice` is no longer in its range, so give each of these
  error framing rather than live progress.
- **`connect()` serialises concurrent attempts** and closes a transport before replacing it;
  `disconnect()` does so whether or not the attempt ever reached "connected".
- Every domain error class now extends `DomainError`. Construction, `type`, `name` and `traceable`
  are unchanged; each instance additionally carries `sourceError`.

### Fixed

- `withProxyHeader` reached the account-info lookup nested inside the deploys and
  signature-request repositories, which always sent the `Referer` header — forbidden on web, so
  the browser dropped it and logged "Refused to set unsafe header" on every feed, deploy and
  signature-request fetch.

### Removed

Only pre-release builds of 2.0.0 exposed these; they are listed for the apps already integrating.

- `createDexTransactionSender`, `IDexTransactionSender`, `ITransactionCallbacks` (`domain/dex`) —
  superseded by the flow runners, which consume an `ICasperSigner` directly. Settlement is
  core-owned via `transactionStatusRepository`.
- `ApprovalState` and the hooks that orchestrated sign/submit/settle: `useSwapStates`,
  `useTransactionStatuses`, `useTokenApprovalFlow`, `useSwapTransaction`, `useWrapTransaction`.
  `dexContractRepository.checkApprovalRequired` stays public.

## [1.4.0] - 2026-06-30 — EIP-712 typed-data signing

### Added

- **EIP-712 typed-data signing module.** New `eip712` domain (entities, repository interface, errors), `repositories/eip712` implementation, `dto/eip712` mappers, and `utils/eip712` helpers (`address`, `digest`, `displayModel`, `recover`, `sign`, `validation`). Supports parsing, validating, building a human-readable display model for, signing, and recovering EIP-712 typed data. Wired into `setupRepositories()` as `eip712Repository`. (#41, #42)
- EIP-712 display enrichment: decode `address` values as Casper keys, human-readable date presentation, and CAIP-2 chain identification. (#51)
- `contractPackageHash` support for CsprTrade token URLs — `getMarketDataProviderUrl()` now deep-links to `https://cspr.trade/token-details/<hash>` instead of the site root. (#43)

### Changed

- Renamed EIP-712 repository methods onto the `…TypedData…` convention (`EIP712Repository.signTypedData`). (#47, #52)
- Bumped CI workflow actions: `actions/checkout` 4→7, `actions/setup-node` 4→6, `actions/upload-artifact` 4→7, `github/codeql-action` 3→4. (#28, #29, #30, #31, #48)
- Bumped runtime and dev dependencies, including `lint-staged` 15→17. (#37, #40, #44, #49)

### Fixed

- Dropped a duplicated chain-name row from the EIP-712 domain rows. (#46)

## [1.3.0] - 2026-05-18

### Added

- Jest-based unit + integration test suite covering DTOs, repositories, and utilities (`src/**/*.test.ts`, `src/setup.integration.test.ts`).
- `scripts/generate-tx-fixtures.cjs` for regenerating transaction test fixtures.
- Grouped logging support in `ILogger` / `Logger` with structured, conditional API-response logging.
- `@types/node` to dev dependencies for improved Node.js type support.
- GitHub Actions workflows for CI (`.github/workflows/ci.yml`) and CodeQL analysis (`.github/workflows/codeql.yml`).
- Issue templates (`bug_report.yml`, `feature_request.yml`, `config.yml`), pull request template, and `CODEOWNERS`.
- Dependabot configuration (`.github/dependabot.yml`) for automated dependency updates.
- Developer Certificate of Origin (`.github/developer-certificate-of-origin`) and expanded `CONTRIBUTING.md` / `SECURITY.md`.
- `.nvmrc` to pin the Node.js version used for development.
- `.editorconfig` for consistent code styling across editors.
- `fast-check` dev dependency and property-based tests for fiat and token formatters (`src/utils/common.property.test.ts`).
- Extended `package.json` metadata: `description`, `license`, `author`, `keywords`, repository fields.
- New NPM scripts for formatting (`yarn format`, `yarn format:check`).

### Changed

- Migrated ESLint config from `.eslintrc.js` to flat-config (`eslint.config.js`) and upgraded ESLint and related plugins.
- `tsconfig.json` switched to a custom configuration (removed `@react-native/typescript-config`); `module` set to `nodenext`.
- Enabled stricter TypeScript compiler options: `noImplicitOverride`, `noFallthroughCasesInSwitch`, `forceConsistentCasingInFileNames`.
- Upgraded `typescript` to `5.9.3` and `uuid` to `14.0.0`.
- `src/utils/crypto.ts` updated for `ArrayBuffer` compatibility.
- Bumped `lru-cache` to `11.3.6` and adjusted the `engines.node` requirement.
- Reformatted tests and source files for improved readability and consistency.

### Fixed

- Internal refactors and dependency overrides to ensure consistent behavior across Node 20 and Node 22.

## [1.2.1]

Tag exists; no GitHub release notes were published. See the
[v1.2.0…v1.2.1 diff](https://github.com/make-software/casper-wallet-core/compare/v1.2.0...v1.2.1).

## [1.2.0] - 2026-03-30 — Activity feed

### Added

- Transaction activity feed.
- New source of fiat prices.

### Changed

- Improved transaction results parsing.

### Fixed

- Miscellaneous bug fixes.

## [1.1.8] - 2025-12-22 — Wasm proxy identification

### Added

- WASM Proxy identification in transaction history.

### Changed

- Improved NFT transaction parsing.
- Improved Undelegate transaction parsing.

## [1.1.7] - 2025-12-02 — Market data

### Added

- `iconUrl` support on deploy DTOs and entities.
- Support for handling CEP-18 entry points; `TxSignatureRequestDto` now validates with `isCep18Action`.

### Changed

- Refined CEP-18 entry-point validation logic.
- `cep-nft-transfer` updated to specify `CLTypeUInt8` for `CLOption` initialization, ensuring proper type handling.
- Refactored repositories to consume environment-based and network-based Casper Wallet API URLs; setup logic updated for improved configurability and maintainability.
- Changed `balance` type from `number` to `string` in token and account response models to ensure consistent handling of large values.

## [1.1.6]

Tag exists; no GitHub release notes were published. See the
[v1.1.5…v1.1.6 diff](https://github.com/make-software/casper-wallet-core/compare/v1.1.5...v1.1.6).

## [1.1.5]

Tag exists; no GitHub release notes were published. See the
[v1.1.4…v1.1.5 diff](https://github.com/make-software/casper-wallet-core/compare/v1.1.4...v1.1.5).

## [1.1.4] - 2025-08-14 — Market data

### Added

- Fiat balance calculations and market data support for tokens using CoinGecko and FriendlyMarket APIs.

## [1.1.3] - 2025-07-21 — Fixes and improvements

### Fixed

- `callerPublicKey` field on the list of CSPR transfers.

## [1.1.2] - 2025-07-14 — Fixes and improvements

### Added

- Support for CEP-95 NFT.
- `IContractPackage` logic.

### Fixed

- Issues with CasperMarket's action on the signature request.

## [1.1.1] - 2025-07-03 — Fixes and improvements

### Changed

- Updated check for WASM proxy.
- Updated `cspr.name` resolution logic.

### Fixed

- Multisig transactions weight calculation.

## [1.1.0] - 2025-06-13 — SignatureRequest

### Added

- `SignatureRequest` business logic.

### Changed

- Refactored `Deploy` business logic.

### Fixed

- Miscellaneous bug fixes.

## [1.0.5] - 2025-05-05

### Added

- App release events.
- App marketing events.

## [1.0.4] - 2025-04-07

### Changed

- Updated `Deploy` cost fetching.

## [1.0.3] - 2025-04-06

### Added

- `tokenIdType` on `INft`.

### Changed

- Library dependencies updated.

## [1.0.2] - 2025-04-05

### Added

- Documentation.

### Changed

- Delegated balances disabled by default.

## [1.0.1] - 2025-02-27

### Added

- Delegation amount min/max validation.
- Validator's reserved-slots data.
- New CSPR Transfer identification logic.

### Fixed

- Miscellaneous bug fixes.

## [1.0.0] - 2025-01-22

- Initial public release. Contains the common logic shared between the Casper Wallet browser extension and the Casper Wallet mobile app.

## [0.9.x and earlier]

Tagged but not published as GitHub Releases. See the
[tag list](https://github.com/make-software/casper-wallet-core/tags) for history.

[2.1.0]: https://github.com/make-software/casper-wallet-core/compare/v2.0.0...v2.1.0
[2.0.0]: https://github.com/make-software/casper-wallet-core/compare/v1.4.0...v2.0.0
[1.4.0]: https://github.com/make-software/casper-wallet-core/compare/v1.3.0...v1.4.0
[1.3.0]: https://github.com/make-software/casper-wallet-core/compare/v1.2.1...v1.3.0
[1.2.1]: https://github.com/make-software/casper-wallet-core/compare/v1.2.0...v1.2.1
[1.2.0]: https://github.com/make-software/casper-wallet-core/compare/v1.1.8...v1.2.0
[1.1.8]: https://github.com/make-software/casper-wallet-core/compare/v1.1.7...v1.1.8
[1.1.7]: https://github.com/make-software/casper-wallet-core/compare/v1.1.6...v1.1.7
[1.1.6]: https://github.com/make-software/casper-wallet-core/compare/v1.1.5...v1.1.6
[1.1.5]: https://github.com/make-software/casper-wallet-core/compare/v1.1.4...v1.1.5
[1.1.4]: https://github.com/make-software/casper-wallet-core/compare/v1.1.3...v1.1.4
[1.1.3]: https://github.com/make-software/casper-wallet-core/compare/v1.1.2...v1.1.3
[1.1.2]: https://github.com/make-software/casper-wallet-core/compare/v1.1.1...v1.1.2
[1.1.1]: https://github.com/make-software/casper-wallet-core/compare/v1.1.0...v1.1.1
[1.1.0]: https://github.com/make-software/casper-wallet-core/compare/v1.0.5...v1.1.0
[1.0.5]: https://github.com/make-software/casper-wallet-core/compare/v1.0.4...v1.0.5
[1.0.4]: https://github.com/make-software/casper-wallet-core/compare/v1.0.3...v1.0.4
[1.0.3]: https://github.com/make-software/casper-wallet-core/compare/v1.0.2...v1.0.3
[1.0.2]: https://github.com/make-software/casper-wallet-core/compare/v1.0.1...v1.0.2
[1.0.1]: https://github.com/make-software/casper-wallet-core/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/make-software/casper-wallet-core/releases/tag/v1.0.0
