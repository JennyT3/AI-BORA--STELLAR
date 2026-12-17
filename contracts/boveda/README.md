# Bóveda

Soroban contract that locks 5,555 XLM (native SAC) and releases the full amount, once,
to whoever submits the code whose SHA-256 matches the stored hash.

- Testnet contract: [CCQPCPWS2QY33QC62XFLIX66ZB24SYG6CQZGDRGDOMNDLRPSBSQOWWKV](https://stellar.expert/explorer/testnet/contract/CCQPCPWS2QY33QC62XFLIX66ZB24SYG6CQZGDRGDOMNDLRPSBSQOWWKV)
- Methods: `init`, `claim(recipient, code)`, `balance`, `is_claimed`, `vault_amount`
- Errors: `#1` already initialized, `#2` not initialized, `#3` invalid amount, `#4` already claimed, `#5` wrong code

```bash
cd contracts/boveda
cargo test
stellar contract build
```
