# Local Hardhat EVM node with the TradeChain contracts deployed on startup.
# The deployment manifest (addresses + actors) is copied to /shared/deployment.json
# so the indexer, GenAI service and frontend all use the same contract addresses.
FROM node:22-slim

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY hardhat.config.ts tsconfig.json ./
COPY contracts ./contracts
COPY scripts ./scripts
COPY abi ./abi
RUN npx hardhat compile

COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh && mkdir -p /shared && chown -R node:node /app /shared

USER node
EXPOSE 8545
HEALTHCHECK --interval=5s --timeout=3s --start-period=60s --retries=30 \
  CMD test -f /shared/deployment.json || exit 1
ENTRYPOINT ["docker-entrypoint.sh"]
