#!/bin/sh
# Start an in-memory Hardhat node, deploy TradeChain, then publish the manifest.
set -eu

rm -f /shared/deployment.json
npx hardhat node --hostname 0.0.0.0 --port 8545 &
NODE_PID=$!

# Wait for the JSON-RPC endpoint.
i=0
until node -e "fetch('http://127.0.0.1:8545',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'eth_chainId',params:[]})}).then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"; do
  i=$((i + 1))
  if [ "$i" -gt 60 ]; then echo "Hardhat node did not start" >&2; exit 1; fi
  sleep 1
done

npx hardhat run scripts/deploy.ts --network localhost
cp deployments/localhost.json /shared/deployment.json.tmp
mv /shared/deployment.json.tmp /shared/deployment.json
echo "TradeChain deployed; manifest published to /shared/deployment.json"

wait "$NODE_PID"
