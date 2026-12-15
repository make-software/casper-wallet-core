// type-only: a value import would pull the sdk into the domain layer
import type { Transaction } from 'casper-js-sdk';
import type { Observable, Subscription } from 'rxjs';
import type {
  ILedgerCasperApp,
  ILedgerEvent,
  ILedgerTransport,
  LedgerAccount,
  LedgerAccountsOptions,
  LedgerEventStatus,
  SignResult,
  TransportAvailabilityCheck,
  TransportCreator,
} from './entities';

export interface ICasperLedgerServiceOptions {
  /**
   * Builds the Casper app for a freshly opened transport, e.g. `t => new CasperApp(t)`. A method,
   * not a property, so a factory typed against the app's own transport class is accepted. The app
   * object, not the transport, produces the `returnCode` values core classifies — swapping the
   * transport leaves error classification untouched, but swapping the app object does not.
   */
  createLedgerApp(transport: ILedgerTransport): ILedgerCasperApp;
  /** Platform hook: detect transport-level "pairing invalidated" errors (RN BLE shapes). Default: () => false. */
  isPairingInvalidatedError?(e: unknown): boolean;
  /**
   * Receives what a `supportsTransactionV1Cb` passed to `signTransaction` threw or rejected with.
   * The signature is returned regardless. Default: the error is dropped.
   */
  onCallbackError?(e: unknown): void;
}

/**
 * A connected Ledger device session. Every method that reports progress does so through
 * {@link subscribeToLedgerEventStatus}, and every failure is a `LedgerError` carrying the
 * `ILedgerEvent` that describes it, except a mismatched fallback in `getSignedTransaction`.
 */
export interface ICasperLedgerService {
  /** Accounts from the last successful {@link getAccountList}; cleared on disconnect. */
  cachedAccounts: LedgerAccount[];
  readonly isConnected: boolean;
  /**
   * Every transition of the connection flag, replayed to each new subscriber. The flag moves on
   * states the event stream reports as something other than `Disconnected` — a locked device is
   * one — so a consumer mirroring that stream cannot derive it.
   */
  readonly connected$: Observable<boolean>;
  subscribeToLedgerEventStatus(onData: (evt: ILedgerEvent) => void): Subscription;
  /**
   * The same events as {@link subscribeToLedgerEventStatus}, un-debounced, for consumers that
   * compose them with another stream — a swap flow merging device prompts into its own progress.
   * Replays the current event to every new subscriber.
   */
  readonly ledgerEvents$: Observable<ILedgerEvent>;
  /** @throws {LedgerError} */
  connect(
    transportCreator: TransportCreator,
    checkTransportAvailability: TransportAvailabilityCheck,
    isBluetoothTransport?: boolean,
  ): Promise<void>;
  disconnect(): Promise<boolean>;
  /** `null` when the Casper app is open and idle; otherwise the status blocking the next call. */
  checkAppInfo(): Promise<LedgerEventStatus | null>;
  /** @throws {LedgerError} */
  getAccountList(options: LedgerAccountsOptions): Promise<void>;
  /** @throws {LedgerError} */
  signTransaction(
    tx: Transaction,
    account: Partial<LedgerAccount>,
    supportsTransactionV1Cb?: (publicKey: string, supports: boolean) => Promise<void>,
    tryRestoreConnection?: () => Promise<void>,
  ): Promise<SignResult>;
  /**
   * @throws {FallbackDeployMismatchError} before the device is asked, when `fallbackTxFromDeploy`
   *   is not the Deploy form of `tx`; no ledger event is emitted for it.
   * @throws {LedgerError}
   */
  getSignedTransaction(
    tx: Transaction,
    account: Partial<Pick<LedgerAccount, 'index'>> & Pick<LedgerAccount, 'publicKey'>,
    fallbackTxFromDeploy?: Transaction,
    supportsTransactionV1Cb?: (publicKey: string, supports: boolean) => Promise<void>,
    tryRestoreConnection?: () => Promise<void>,
  ): Promise<Transaction>;
  /** @throws {LedgerError} */
  signMessage(
    message: string,
    account: Partial<LedgerAccount>,
    tryRestoreConnection?: () => Promise<void>,
  ): Promise<Pick<SignResult, 'signature' | 'signatureHex'>>;
}
