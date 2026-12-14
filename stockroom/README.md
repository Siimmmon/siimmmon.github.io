# StockRoom Manager

[Try the interactive demo](https://siimmmon.github.io/stockroom/) · [See the portfolio](https://siimmmon.github.io/#work)

StockRoom Manager tracks separate quantities for pieces, boxes and cartons. Pick **Packing tape**, choose **Adjust stock** and reduce the number of pieces by three. The count falls from 24 to 21. **Stock history** shows the change, the resulting balance and your note. Boxes and cartons stay the same.

The public demo runs the React interface with fictional inventory in memory. Reloading or selecting **Reset demo** restores the opening balances. The demo skips sign-in and account management. It never connects to a shared database.

## Full application

The local app uses ASP.NET Core 10 and SQLite. The first admin creates staff accounts, registers items and reviews history. Staff can record stock movements. The API applies role checks and validates updates. A transaction saves each accepted change and its history entry together.

| File | Purpose |
| --- | --- |
| [app.jsx](app.jsx) | React views, forms, session flow and API calls |
| [Program.cs](Program.cs) | ASP.NET Core endpoints, sign-in and permissions |
| [StockStore.cs](StockStore.cs) | SQLite tables, stock adjustments and history |
| [sample-data.js](sample-data.js) | Browser-only demo data and actions |
| [build.cjs](build.cjs) | Builds both the static demo and the local app |

## Run locally

Use Node.js 22, npm, PowerShell 7 and the .NET 10 SDK. From the repository root, run the following commands.

```powershell
Set-Location stockroom
npm install
npm run build
$env:STOCK_PORT = '5007'
$env:STOCK_SETUP_CODE = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(24))
Write-Host $env:STOCK_SETUP_CODE
dotnet run --project Stock.csproj --no-launch-profile
```

Open [the local app](http://127.0.0.1:5007/). On first launch, enter the setup code printed in your terminal and choose a username and password for the first admin. Keep the code private. The server listens on the local machine and creates a new database in `data/inventory.db`. The server uses `wwwroot` for the compiled UI.

## Rebuild the public demo

Run `npm run build` from this directory to regenerate `demo.js` and the local UI. The demo is served from `index.html`. Only the static version is hosted on GitHub Pages. Keep databases, setup codes, account details and local build directories out of commits.
