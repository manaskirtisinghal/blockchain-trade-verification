# TradeChain development setup

These steps use Windows PowerShell. The Hardhat counter is a starter example,
not the letter-of-credit contract.

## Install and verify tools

- VS Code: `code --version`
- Python 3.12 or later: `python --version`
- Node.js 22.13 or later in the Node 22 LTS line: `node --version` and `npm.cmd --version`
- Go (required for the indexer and API): `go version`
- Git: `git --version`
- Docker Desktop: start it, then run `docker version` and `docker compose version`
- SQLite is included with Python: `python -c "import sqlite3; print(sqlite3.sqlite_version)"`
- Chrome for browser testing and a screen recorder for the demo.
- The event tool list recommends Continue or Cline in VS Code; open the
  extension and verify its model connection.

Install tools from their official sites: [Python](https://www.python.org/downloads/),
[Node.js](https://nodejs.org/), [Go](https://go.dev/dl/),
[Git](https://git-scm.com/downloads), and [Docker Desktop](https://www.docker.com/products/docker-desktop/).
Restart VS Code after installation if commands are not recognized.

## Get the project

```powershell
git clone https://github.com/ewfx/codeiton26-uc03-t11.git
cd codeiton26-uc03-t11
Copy-Item .env.example .env
```

If you already have the repository, open its folder and run `git pull` instead.
Do not overwrite an existing `.env` with your settings or commit secrets.

## Set up Solidity

```powershell
cd code\blockchain
npm.cmd ci
npx.cmd hardhat test
```

The first install needs internet access for npm packages; the first test also
downloads the configured Solidity compiler. A successful run reports five
passing starter tests. `npm.cmd` and `npx.cmd` work even when PowerShell blocks
the npm script wrappers. Dependencies are pinned in `package-lock.json`.

Run `npm.cmd audit` to review current advisories. The initial setup reported
high-severity transitive dependency advisories; `npm audit fix --force` proposes
breaking downgrades, so review compatibility before changing versions.

## Python and Go services

The verification service and Go indexer/API have not been implemented yet.
`requirements.txt` contains no Python packages at present. Add the actual
dependencies and setup commands as those components are developed. The root
Dockerfile is a placeholder and cannot build the application yet.

Use synthetic data and a local EVM chain or testnet, as required by
`docs/Data and FAQs/Problem_Statement.md`. See the FAQ and data guide there for
the full project requirements.
