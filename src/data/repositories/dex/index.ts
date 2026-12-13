import {
  ApprovalEntryPointError,
  CasperNetwork,
  CSPR_COIN,
  CSPR_NATIVE_TOKEN_ID,
  DEX_PAYMENT_AMOUNT,
  DexError,
  DexErrorType,
  EntryPointAuthorityReason,
  IBuildApprovalParams,
  IBuildRevokeApprovalParams,
  IBuildSwapParams,
  IBuildUnwrapParams,
  IBuildWrapParams,
  IBuiltDexTransaction,
  ICasperRpcOptions,
  IDexConfig,
  IDexContractRepository,
  IDexTokenWithAmount,
  ILogger,
  isDexError,
  MAX_DEADLINE,
  MAX_SLIPPAGE,
  MIN_DEADLINE,
  SwapDecimalsError,
  SwapQuoteType,
} from '../../../domain';
import { Args, CLTypeKey, CLTypeUInt8, CLValue, Key, PublicKey, RpcClient } from 'casper-js-sdk';
import { sha256 } from '@noble/hashes/sha2';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils';
import Decimal from 'decimal.js';
import {
  getContractHash,
  getDictionaryValue,
  keysToHex,
} from '../../../utils/casperSdk/dex-contract';
import {
  createCep18DecimalsCaches,
  createContractEntryPointCaches,
  getEntryPointAuthorityReason,
  readCep18Decimals,
  resolvePackageEntryPoint,
} from '../../../utils/casperSdk/entry-point-type';
import { getCep18DecimalsRefusal } from '../../dto/common';
import { createCasperRpcClient } from '../../../utils/casperSdk/rpcClient';
import { getCasperSdkChainName } from '../../../utils/casperSdk/network';
import {
  calculateMaxAmountWithSlippage,
  calculateMinAmountWithSlippage,
  isKeysEqual,
} from '../../../utils';
import {
  createContractDeploy,
  createContractPackageCallTransaction,
  createSessionWasmTransaction,
  createWASMContractDeploy,
} from './transactionBuilders';

/** `IDexConfig` with the setup factory's defaults applied and the setup-wide wrapped-CSPR hash. */
export interface IResolvedDexConfig {
  tradeContractPackageHash: Record<CasperNetwork, string>;
  wrappedCsprContractPackageHash: Record<CasperNetwork, string>;
  gasPriceTolerance: number;
  expectedProxyWasmSha256?: string;
  // Optional here, required on `IDexConfig`: the runtime guard still has to hold for JavaScript
  // callers.
  getProxyWasm?: IDexConfig['getProxyWasm'];
}

export class DexContractRepository implements IDexContractRepository {
  constructor(
    private _grpcUrl: Record<CasperNetwork, string>,
    private _dexConfig: IResolvedDexConfig,
    private _httpAuthorizationHeader?: string,
    private _rpcOptions: ICasperRpcOptions = {},
    private _log?: ILogger,
  ) {}

  private _verifiedProxyWasm?: Uint8Array;

  private _entryPointCache = createContractEntryPointCaches();

  private _decimalsCache = createCep18DecimalsCaches();

  async getAllowance(params: {
    network: CasperNetwork;
    contractPackageHash: string;
    publicKey: string;
    operatorContractPackageHash?: string;
  }): Promise<string> {
    const { network, contractPackageHash, publicKey, operatorContractPackageHash } = params;

    try {
      const client = this._getClient(network);
      const { contractHash } = await getContractHash(contractPackageHash, client);

      const key = CLValue.newCLKey(
        Key.newKey(PublicKey.fromHex(publicKey).accountHash().toPrefixedString()),
      );
      const operator = CLValue.newCLKey(
        Key.newKey(operatorContractPackageHash ?? this._tradeContractPackageHash(network)),
      );

      const dictKey = keysToHex(key, operator);

      const allowanceResult = await getDictionaryValue(client, contractHash, 'allowances', dictKey);

      // `''` means the dictionary has no entry for this spender; a failed read throws instead.
      return allowanceResult?.toString() ?? '';
    } catch (e) {
      this._processError(e, 'getAllowance');
    }
  }

  async checkApprovalRequired(params: {
    network: CasperNetwork;
    contractPackageHash: string;
    publicKey: string;
    requiredAmount: string;
  }): Promise<boolean> {
    const { network, contractPackageHash, publicKey, requiredAmount } = params;

    // CSPR (wrapped as WCSPR on-chain) doesn't require approval.
    if (contractPackageHash === this._wrappedCsprContractPackageHash(network)) {
      return false;
    }

    try {
      const allowance = await this.getAllowance({
        network,
        contractPackageHash,
        publicKey,
        operatorContractPackageHash: this._tradeContractPackageHash(network),
      });

      return new Decimal(allowance || '0').lt(new Decimal(requiredAmount || '0'));
    } catch (e) {
      // Fail-safe: an unreadable allowance reads as "approval required", never "already approved".
      this._log?.reportError(e, 'DexContractRepository.checkApprovalRequired: allowance read');

      return true;
    }
  }

  async getLatestBlockTime(params: { network: CasperNetwork }): Promise<number> {
    try {
      const client = this._getClient(params.network);
      const result = await client.getLatestBlock();

      return result.block.timestamp.toMilliseconds();
    } catch (e) {
      this._processError(e, 'getLatestBlockTime');
    }
  }

  /** See {@link IDexContractRepository.buildRevokeApprovalTransaction}. */
  async buildRevokeApprovalTransaction(
    params: IBuildRevokeApprovalParams,
  ): Promise<IBuiltDexTransaction> {
    const { network, publicKey, contractPackageHash, useTransactionV1 } = params;

    return this.buildApprovalTransaction({
      network,
      publicKey,
      contractPackageHash,
      useTransactionV1,
      amount: '0',
    });
  }

  /** Direct contract-package call, no WASM proxy. Returns an unsigned transaction or deploy. */
  async buildApprovalTransaction(params: IBuildApprovalParams): Promise<IBuiltDexTransaction> {
    const { network, publicKey, contractPackageHash, amount, decimals, useTransactionV1 } = params;

    try {
      const chainName = getCasperSdkChainName(network);
      const entryPoint = 'approve';
      const paymentMotes = DEX_PAYMENT_AMOUNT.approve;

      const runtimeArgs = Args.fromMap({
        spender: CLValue.newCLKey(Key.newKey(this._tradeContractPackageHash(network))),
        amount: CLValue.newCLUInt256(amount),
      });

      const pinned = await this._resolveApprovalVersion(
        contractPackageHash,
        entryPoint,
        network,
        useTransactionV1,
      );

      if (decimals !== undefined) {
        await this._assertOnChainDecimals(
          contractPackageHash,
          decimals,
          network,
          'buildApprovalTransaction',
        );
      }

      if (useTransactionV1) {
        const transaction = createContractPackageCallTransaction({
          publicKey,
          chainName,
          entryPoint,
          paymentMotes,
          runtimeArgs,
          contractPackageHash,
          gasPriceTolerance: this._dexConfig.gasPriceTolerance,
          ...pinned,
        });

        return { kind: 'approve', entryPoint, paymentMotes, transaction };
      }

      const deploy = createContractDeploy({
        publicKey,
        chainName,
        paymentMotes,
        entryPoint,
        runtimeArgs,
        contractPackageHash,
        gasPriceTolerance: this._dexConfig.gasPriceTolerance,
        contractVersion: pinned.contractVersion,
      });

      return { kind: 'approve', entryPoint, paymentMotes, deploy };
    } catch (e) {
      this._processError(e, 'buildApprovalTransaction');
    }
  }

  private async _assertOnChainDecimals(
    contractPackageHash: string,
    apiDecimals: number,
    network: CasperNetwork,
    type: 'buildApprovalTransaction' | 'buildSwapTransaction',
    isNative = false,
  ): Promise<void> {
    const packageHex = contractPackageHash.replace('hash-', '');
    const onChainDecimals = isNative
      ? CSPR_COIN.decimals
      : await readCep18Decimals(
          packageHex,
          null,
          this._getClient(network),
          this._decimalsCache(network),
          this._log,
        );
    const reason = getCep18DecimalsRefusal(apiDecimals, onChainDecimals);

    if (reason) {
      const error = new SwapDecimalsError(
        reason,
        contractPackageHash,
        apiDecimals,
        onChainDecimals,
        type,
      );
      this._log?.reportError(
        error,
        `Token decimals refused: ${reason} (package ${packageHex}, ${network}, API ${apiDecimals}, on-chain ${onChainDecimals})`,
      );
      throw error;
    }
  }

  private async _resolveApprovalVersion(
    contractPackageHash: string,
    entryPoint: string,
    network: CasperNetwork,
    useTransactionV1: boolean,
  ): Promise<{ contractVersion: number; protocolVersionMajor: number }> {
    const resolved = await resolvePackageEntryPoint(
      contractPackageHash.replace('hash-', ''),
      entryPoint,
      this._getClient(network),
      this._entryPointCache(network),
      this._log,
    );
    const reason = getEntryPointAuthorityReason(resolved?.entryPointType);
    const refuse = (refusal: EntryPointAuthorityReason, cause: string): never => {
      const error = new ApprovalEntryPointError(refusal);
      this._log?.reportError(
        error,
        `Approval refused: ${cause} (package ${contractPackageHash}, entry point ${entryPoint}, ${network})`,
      );
      throw error;
    };

    if (!resolved) {
      return refuse('unverifiedEntryPoint', 'entry point could not be resolved');
    }

    if (reason) {
      return refuse(reason, `${resolved.entryPointType} entry point`);
    }

    if (!useTransactionV1 && !resolved.versionOnlyPinIsBound) {
      return refuse(
        'unverifiedEntryPoint',
        `version ${resolved.contractVersion} is not bound by a version-only pin in a Deploy`,
      );
    }

    return {
      contractVersion: resolved.contractVersion,
      protocolVersionMajor: resolved.protocolVersionMajor,
    };
  }

  /**
   * WASM-proxy call. The entry-point names and the inner-arg names/order below are what the
   * deployed trade contract expects — changing either breaks the on-chain call.
   */
  async buildSwapTransaction(params: IBuildSwapParams): Promise<IBuiltDexTransaction> {
    const {
      network,
      publicKey,
      firstToken,
      secondToken,
      path,
      quoteType,
      slippage,
      deadline,
      useTransactionV1,
    } = params;

    try {
      const chainName = getCasperSdkChainName(network);
      this._assertSlippage(slippage);
      this._assertDeadline(deadline);
      this._assertRouteEndpoints({ network, path, firstToken, secondToken });

      const firstTokenAmountRaw = firstToken.amountRaw;
      const secondTokenAmountRaw = secondToken.amountRaw;

      const firstTokenAmountRawMax = calculateMaxAmountWithSlippage(firstTokenAmountRaw, slippage);
      const secondTokenAmountRawMin = calculateMinAmountWithSlippage(
        secondTokenAmountRaw,
        slippage,
      );

      const isFirstTokenNative = firstToken.id === CSPR_NATIVE_TOKEN_ID;
      const isSecondTokenNative = secondToken.id === CSPR_NATIVE_TOKEN_ID;
      const isBothTokensNotNative = !isFirstTokenNative && !isSecondTokenNative;

      // A CSPR-for-CSPR swap is invalid, and has to be rejected before the chain below —
      // `isFirstTokenNative` would otherwise claim it and the final fallback is unreachable.
      let entryPoint: string;
      if (isFirstTokenNative && isSecondTokenNative) {
        throw new Error('Invalid swap entry point');
      } else if (isFirstTokenNative) {
        entryPoint =
          quoteType === SwapQuoteType.ExactIn
            ? 'swap_exact_cspr_for_tokens'
            : 'swap_cspr_for_exact_tokens';
      } else if (isSecondTokenNative) {
        entryPoint =
          quoteType === SwapQuoteType.ExactIn
            ? 'swap_exact_tokens_for_cspr'
            : 'swap_tokens_for_exact_cspr';
      } else if (isBothTokensNotNative) {
        entryPoint =
          quoteType === SwapQuoteType.ExactIn
            ? 'swap_exact_tokens_for_tokens'
            : 'swap_tokens_for_exact_tokens';
      } else {
        throw new Error('Invalid swap entry point');
      }

      for (const token of [firstToken, secondToken]) {
        await this._assertOnChainDecimals(
          token.packageHash,
          token.decimals,
          network,
          'buildSwapTransaction',
          token.id === CSPR_NATIVE_TOKEN_ID,
        );
      }

      // Block time, not device time: the contract compares the deadline against the chain's
      // clock, so a drifted device clock would otherwise shorten or silently extend it.
      const blockTime = await this.getLatestBlockTime({ network });
      const deadlineArg = blockTime + 1000 * 60 * deadline;
      const account = PublicKey.fromHex(publicKey).accountHash().toPrefixedString();

      const amountArg = isFirstTokenNative
        ? quoteType === SwapQuoteType.ExactIn
          ? firstTokenAmountRaw
          : firstTokenAmountRawMax
        : '0';

      const rawArgsBytes = Args.fromMap({
        path: CLValue.newCLList(
          CLTypeKey,
          path.map(item => CLValue.newCLKey(Key.newKey(item))),
        ),
        to: CLValue.newCLKey(Key.newKey(account)),
        deadline: CLValue.newCLUint64(deadlineArg),

        ...(isFirstTokenNative && quoteType === SwapQuoteType.ExactIn
          ? { amount_out_min: CLValue.newCLUInt256(secondTokenAmountRawMin) }
          : {}),

        ...(isFirstTokenNative && quoteType === SwapQuoteType.ExactOut
          ? { amount_out: CLValue.newCLUInt256(secondTokenAmountRaw) }
          : {}),

        ...((isSecondTokenNative || isBothTokensNotNative) && quoteType === SwapQuoteType.ExactIn
          ? {
              amount_in: CLValue.newCLUInt256(firstTokenAmountRaw),
              amount_out_min: CLValue.newCLUInt256(secondTokenAmountRawMin),
            }
          : {}),

        ...((isSecondTokenNative || isBothTokensNotNative) && quoteType === SwapQuoteType.ExactOut
          ? {
              amount_in_max: CLValue.newCLUInt256(firstTokenAmountRawMax),
              amount_out: CLValue.newCLUInt256(secondTokenAmountRaw),
            }
          : {}),
      }).toBytes();

      const argsBytes = Array.from(rawArgsBytes, byte => CLValue.newCLUint8(byte));

      const wasmBinary = await this._loadProxyWasm();

      const runtimeArgs = Args.fromMap({
        package_hash: CLValue.newCLByteArray(
          hexToBytes(this._tradeContractPackageHash(network).replace('hash-', '')),
        ),
        entry_point: CLValue.newCLString(entryPoint),
        args: CLValue.newCLList(CLTypeUInt8, argsBytes),
        attached_value: CLValue.newCLUInt512(amountArg),
        amount: CLValue.newCLUInt512(amountArg),
      });

      const paymentMotes = isBothTokensNotNative
        ? DEX_PAYMENT_AMOUNT.swapTokenForToken
        : DEX_PAYMENT_AMOUNT.swapCsprForToken;

      if (useTransactionV1) {
        const transaction = await createSessionWasmTransaction({
          publicKey,
          chainName,
          paymentMotes,
          wasmBinary,
          runtimeArgs,
          gasPriceTolerance: this._dexConfig.gasPriceTolerance,
          rpcClient: this._getClient(network),
        });

        return { kind: 'swap', entryPoint, paymentMotes, transaction };
      }

      const deploy = createWASMContractDeploy({
        publicKey,
        chainName,
        paymentMotes,
        wasmBinary,
        runtimeArgs,
        gasPriceTolerance: this._dexConfig.gasPriceTolerance,
      });

      return { kind: 'swap', entryPoint, paymentMotes, deploy };
    } catch (e) {
      this._processError(e, 'buildSwapTransaction');
    }
  }

  /**
   * WASM-proxy call to WCSPR's `deposit`. The entry point takes no named args — the amount
   * minted is whatever CSPR the proxy attaches.
   */
  async buildWrapTransaction(params: IBuildWrapParams): Promise<IBuiltDexTransaction> {
    const { network, publicKey, motesAmount, useTransactionV1 } = params;

    try {
      const chainName = getCasperSdkChainName(network);
      const entryPoint = 'deposit';

      const rawArgsBytes = Args.fromMap({}).toBytes();
      const argsBytes = Array.from(rawArgsBytes, byte => CLValue.newCLUint8(byte));

      const wasmBinary = await this._loadProxyWasm();

      const runtimeArgs = Args.fromMap({
        package_hash: CLValue.newCLByteArray(
          hexToBytes(this._wrappedCsprContractPackageHash(network).replace('hash-', '')),
        ),
        entry_point: CLValue.newCLString(entryPoint),
        args: CLValue.newCLList(CLTypeUInt8, argsBytes),
        attached_value: CLValue.newCLUInt512(motesAmount),
        amount: CLValue.newCLUInt512(motesAmount),
      });

      const paymentMotes = DEX_PAYMENT_AMOUNT.wrap;

      if (useTransactionV1) {
        const transaction = await createSessionWasmTransaction({
          publicKey,
          chainName,
          paymentMotes,
          wasmBinary,
          runtimeArgs,
          gasPriceTolerance: this._dexConfig.gasPriceTolerance,
          rpcClient: this._getClient(network),
        });

        return { kind: 'wrap', entryPoint, paymentMotes, transaction };
      }

      const deploy = createWASMContractDeploy({
        publicKey,
        chainName,
        paymentMotes,
        wasmBinary,
        runtimeArgs,
        gasPriceTolerance: this._dexConfig.gasPriceTolerance,
      });

      return { kind: 'wrap', entryPoint, paymentMotes, deploy };
    } catch (e) {
      this._processError(e, 'buildWrapTransaction');
    }
  }

  /**
   * WASM-proxy call to WCSPR's `withdraw`. Burns the caller's own WCSPR, so nothing is
   * attached to the proxy call.
   */
  async buildUnwrapTransaction(params: IBuildUnwrapParams): Promise<IBuiltDexTransaction> {
    const { network, publicKey, rawAmount, useTransactionV1 } = params;

    try {
      const chainName = getCasperSdkChainName(network);
      const entryPoint = 'withdraw';

      const rawArgsBytes = Args.fromMap({
        amount: CLValue.newCLUInt256(rawAmount),
      }).toBytes();
      const argsBytes = Array.from(rawArgsBytes, byte => CLValue.newCLUint8(byte));

      const wasmBinary = await this._loadProxyWasm();

      const runtimeArgs = Args.fromMap({
        package_hash: CLValue.newCLByteArray(
          hexToBytes(this._wrappedCsprContractPackageHash(network).replace('hash-', '')),
        ),
        entry_point: CLValue.newCLString(entryPoint),
        args: CLValue.newCLList(CLTypeUInt8, argsBytes),
        attached_value: CLValue.newCLUInt512(0),
        amount: CLValue.newCLUInt512(0),
      });

      const paymentMotes = DEX_PAYMENT_AMOUNT.unwrap;

      if (useTransactionV1) {
        const transaction = await createSessionWasmTransaction({
          publicKey,
          chainName,
          paymentMotes,
          wasmBinary,
          runtimeArgs,
          gasPriceTolerance: this._dexConfig.gasPriceTolerance,
          rpcClient: this._getClient(network),
        });

        return { kind: 'unwrap', entryPoint, paymentMotes, transaction };
      }

      const deploy = createWASMContractDeploy({
        publicKey,
        chainName,
        paymentMotes,
        wasmBinary,
        runtimeArgs,
        gasPriceTolerance: this._dexConfig.gasPriceTolerance,
      });

      return { kind: 'unwrap', entryPoint, paymentMotes, deploy };
    } catch (e) {
      this._processError(e, 'buildUnwrapTransaction');
    }
  }

  /**
   * The slippage bound is the user's only defence against a sandwich attack, and at `100` it
   * degenerates to `amount_out_min: 0`. Enforced here rather than left to `clampSlippageValue`,
   * because this is the chokepoint every consumer's payload passes through.
   */
  private _assertSlippage(slippage: number): void {
    if (!Number.isFinite(slippage) || slippage < 0 || slippage > MAX_SLIPPAGE) {
      throw new Error(
        `Invalid slippage "${slippage}": expected a percent in [0, ${MAX_SLIPPAGE}]. Note that the quote's \`recommendedSlippageBps\` is in basis points, not percent.`,
      );
    }
  }

  private _assertDeadline(deadline: number): void {
    if (!Number.isFinite(deadline) || deadline < MIN_DEADLINE || deadline > MAX_DEADLINE) {
      throw new Error(
        `Invalid deadline "${deadline}": expected minutes in [${MIN_DEADLINE}, ${MAX_DEADLINE}]`,
      );
    }
  }

  /**
   * The route comes from the trade API and is encoded verbatim into the signed payload, while
   * the UI renders the locally-selected tokens. `amount_out_min` bounds the quantity delivered
   * but not its identity, so a substituted terminal hop would pay the user in a token they
   * never chose. Pin both ends to the tokens the user actually selected.
   */
  private _assertRouteEndpoints(params: {
    network: CasperNetwork;
    path: string[];
    firstToken: IDexTokenWithAmount;
    secondToken: IDexTokenWithAmount;
  }): void {
    const { network, path, firstToken, secondToken } = params;

    if (path.length < 2) {
      throw new Error(`Invalid swap route: expected at least 2 hops, got ${path.length}`);
    }

    const wrappedCspr = this._wrappedCsprContractPackageHash(network);
    const onChainHash = (token: IDexTokenWithAmount): string =>
      token.id === CSPR_NATIVE_TOKEN_ID ? wrappedCspr : token.packageHash;

    const expectedIn = onChainHash(firstToken);
    const expectedOut = onChainHash(secondToken);

    if (!isKeysEqual(path[0], expectedIn)) {
      throw new Error(
        `Invalid swap route: route starts at "${path[0]}", expected the selected input token "${expectedIn}"`,
      );
    }

    if (!isKeysEqual(path[path.length - 1], expectedOut)) {
      throw new Error(
        `Invalid swap route: route ends at "${path[path.length - 1]}", expected the selected output token "${expectedOut}"`,
      );
    }
  }

  private _getClient(network: CasperNetwork): RpcClient {
    return createCasperRpcClient(this._grpcUrl[network], {
      ...this._rpcOptions,
      ...(this._httpAuthorizationHeader
        ? { authorizationHeader: this._httpAuthorizationHeader }
        : {}),
    });
  }

  /** Loaded once, then verified against `expectedProxyWasmSha256` when one is configured. */
  private async _loadProxyWasm(): Promise<Uint8Array> {
    if (!this._dexConfig.getProxyWasm) {
      throw new Error(
        'dexConfig.getProxyWasm is required to build swap, wrap and unwrap transactions (proxy_caller.wasm bytes)',
      );
    }

    if (this._verifiedProxyWasm) {
      return this._verifiedProxyWasm;
    }

    const wasmBinary = await this._dexConfig.getProxyWasm();
    const { expectedProxyWasmSha256 } = this._dexConfig;

    if (expectedProxyWasmSha256) {
      const actual = bytesToHex(sha256(wasmBinary));

      if (actual.toLowerCase() !== expectedProxyWasmSha256.toLowerCase().replace(/^0x/, '')) {
        throw new Error(
          `proxy_caller.wasm does not match the expected sha256: got "${actual}", expected "${expectedProxyWasmSha256}"`,
        );
      }
    }

    this._verifiedProxyWasm = wasmBinary;

    return wasmBinary;
  }

  /** An empty hash would build a zero-length address that is signed, submitted and then reverts. */
  private _requireContractPackageHash(
    hash: string | undefined,
    kind: 'trade' | 'wrapped-CSPR',
    network: CasperNetwork,
  ): string {
    if (!hash) {
      throw new Error(
        `No ${kind} contract package hash configured for "${network}". Supply one through \`dexConfig\`.`,
      );
    }

    return hash;
  }

  private _tradeContractPackageHash(network: CasperNetwork): string {
    return this._requireContractPackageHash(
      this._dexConfig.tradeContractPackageHash[network],
      'trade',
      network,
    );
  }

  private _wrappedCsprContractPackageHash(network: CasperNetwork): string {
    return this._requireContractPackageHash(
      this._dexConfig.wrappedCsprContractPackageHash[network],
      'wrapped-CSPR',
      network,
    );
  }

  private _processError(e: unknown, type: DexErrorType): never {
    if (isDexError(e)) {
      throw e;
    }

    throw new DexError(e, type);
  }
}
