import {
  Keypair,
  Horizon,
  TransactionBuilder,
  Networks,
  Operation,
  Asset,
  BASE_FEE,
} from '@stellar/stellar-sdk';

// Configuration
const HORIZON_URL = 'https://horizon-testnet.stellar.org';
const NETWORK_PASSPHRASE = Networks.TESTNET;

export interface PaymentRequest {
  asset: string;
  signedTxXdr: string;
  sourceAccount: string;
  amount: string;
  destination: string;
  validUntilLedger: number;
  nonce: string;
}

export class X402Client {
  private server: Horizon.Server;
  private keypair: Keypair;

  constructor(secretKey: string) {
    this.server = new Horizon.Server(HORIZON_URL);
    this.keypair = Keypair.fromSecret(secretKey);
  }

  async payForService(
    serviceUrl: string,
    destinationAddress: string,
    amount: string
  ): Promise<string> {
    try {
      // Load account
      const account = await this.server.loadAccount(this.keypair.publicKey());
      
      // Build transaction
      const transaction = new TransactionBuilder(account, {
        fee: BASE_FEE,
        networkPassphrase: NETWORK_PASSPHRASE,
      })
        .addOperation(
          Operation.payment({
            destination: destinationAddress,
            asset: Asset.native(),
            amount: amount,
          })
        )
        .setTimeout(30)
        .build();

      // Sign
      transaction.sign(this.keypair);

      // Submit
      const result = await this.server.submitTransaction(transaction);
      return result.hash;
    } catch (error) {
      console.error('Payment failed:', error);
      throw error;
    }
  }

  getPublicKey(): string {
    return this.keypair.publicKey();
  }
}
