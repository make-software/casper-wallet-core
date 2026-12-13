import {
  Args,
  CLValue,
  CasperNetworkName,
  ContractCallBuilder,
  ContractHash,
  DEFAULT_DEPLOY_TTL,
  Deploy,
  DeployHeader,
  Duration,
  ExecutableDeployItem,
  Key,
  KeyTypeID,
  PublicKey,
  StoredVersionedContractByHash,
  Timestamp,
  Transaction,
} from 'casper-js-sdk';

export interface IMakeCep18TransferDeployParams {
  contractPackageHash: string;
  senderPublicKeyHex: string;
  recipientPublicKeyHex: string;
  /** Motes (token's own decimals). */
  transferAmount: string;
  /** Motes (CSPR). */
  paymentAmount: string;
  chainName?: string;
  ttl?: number;
  timestamp?: string;
  gasPrice?: number;
  /** Package version to call; omitted, the node runs the package's latest enabled one. */
  contractVersion?: number;
  /** Protocol major of `contractVersion`. Only a TransactionV1 can carry it. */
  protocolVersionMajor?: number;
}

export interface IMakeCep18TransferTransactionParams extends IMakeCep18TransferDeployParams {
  casperNetworkApiVersion: string;
}

const getRuntimeArgsForCep18Transfer = (recipientPublicKeyHex: string, transferAmount: string) =>
  Args.fromMap({
    recipient: CLValue.newCLKey(
      Key.createByType(
        PublicKey.fromHex(recipientPublicKeyHex).accountHash().toPrefixedString(),
        KeyTypeID.Account,
      ),
    ),
    amount: CLValue.newCLUInt256(transferAmount),
  });

/**
 * A `Deploy` calling the CEP-18 package's `transfer`. Without `contractVersion` it equals
 * casper-js-sdk 5.3.1's `makeCep18TransferDeploy`.
 */
export const makeCep18TransferDeploy = ({
  contractPackageHash,
  senderPublicKeyHex,
  recipientPublicKeyHex,
  transferAmount,
  paymentAmount,
  chainName = CasperNetworkName.Mainnet,
  ttl = DEFAULT_DEPLOY_TTL,
  timestamp,
  gasPrice = 1,
  contractVersion,
}: IMakeCep18TransferDeployParams): Deploy => {
  const session = new ExecutableDeployItem();

  session.storedVersionedContractByHash = new StoredVersionedContractByHash(
    ContractHash.newContract(contractPackageHash),
    'transfer',
    getRuntimeArgsForCep18Transfer(recipientPublicKeyHex, transferAmount),
    contractVersion,
  );

  const deployHeader = DeployHeader.default();
  deployHeader.account = PublicKey.newPublicKey(senderPublicKeyHex);
  deployHeader.chainName = chainName;
  deployHeader.ttl = new Duration(ttl);
  deployHeader.gasPrice = gasPrice;

  if (timestamp) {
    deployHeader.timestamp = Timestamp.fromJSON(timestamp);
  }

  return Deploy.makeDeploy(
    deployHeader,
    ExecutableDeployItem.standardPayment(paymentAmount),
    session,
  );
};

/**
 * A TransactionV1 package call on a 2.x network, else the {@link makeCep18TransferDeploy} Deploy.
 * Without a version it equals casper-js-sdk 5.3.1's `makeCep18TransferTransaction`, except that
 * the non-2.x Deploy also carries `gasPrice`.
 */
export const makeCep18TransferTransaction = ({
  contractPackageHash,
  senderPublicKeyHex,
  recipientPublicKeyHex,
  transferAmount,
  paymentAmount,
  chainName = CasperNetworkName.Mainnet,
  ttl = DEFAULT_DEPLOY_TTL,
  timestamp,
  casperNetworkApiVersion,
  gasPrice = 1,
  contractVersion,
  protocolVersionMajor,
}: IMakeCep18TransferTransactionParams): Transaction => {
  if (!casperNetworkApiVersion.startsWith('2.')) {
    return Transaction.fromDeploy(
      makeCep18TransferDeploy({
        contractPackageHash,
        senderPublicKeyHex,
        recipientPublicKeyHex,
        transferAmount,
        paymentAmount,
        chainName,
        ttl,
        timestamp,
        gasPrice,
        contractVersion,
      }),
    );
  }

  let txBuilder = new ContractCallBuilder()
    .byPackageHash(contractPackageHash, contractVersion, protocolVersionMajor)
    .entryPoint('transfer')
    .from(PublicKey.fromHex(senderPublicKeyHex))
    .chainName(chainName)
    .payment(Number(paymentAmount), gasPrice)
    .ttl(ttl)
    .runtimeArgs(getRuntimeArgsForCep18Transfer(recipientPublicKeyHex, transferAmount));

  if (timestamp) {
    txBuilder = txBuilder.timestamp(Timestamp.fromJSON(timestamp));
  }

  return txBuilder.build();
};
