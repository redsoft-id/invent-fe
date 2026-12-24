# sv

Everything you need to build a Svelte project, powered by [`sv`](https://github.com/sveltejs/cli).

## Master data API

During local development, master data is read from `http://127.0.0.1:3000` through the Vite `/api` proxy:

- `GET /users`: `user_id`, `full_name`, `email`, `role`, `division_id`, `is_active`
- `GET /items`: `item_id`, `sku`, `item_name`, `unit`, `is_active`
- `GET /divisions`: `division_id`, `code`, `name`, `is_central`, `is_active`
- `GET /stock-movement-ledger`: optional `division_id`, `movement_type`, `date_from`, `date_to`, and `search` query parameters. Returns an array of ledger rows with `id`, `date`, `ref_no`, `document_id`, `movement_type`, `division_id`, `counterparty_division_id`, `item_id`, `qty_change`, `actor_name`, `note`, `division_code`, `division_name`, `counterparty_division_name`, `sku`, `item_name`, `unit`, and `is_active`.

IDs may be strings or numbers. Roles must be `admin`, `central`, or `staff`. These master data endpoints are read-only integrations. Receive Stock submissions are sent to `POST /transfers/stock-in` with the selected central division, receipt date, user, reference number, notes, and item lines. Other create, edit, deactivate, and inventory operations still use the local demo store.

For deployment, configure the hosting server to proxy `/api` to the API service, or configure the API URL and CORS policy for that environment.

## Creating a project

If you're seeing this, you've probably already done this step. Congrats!

```sh
# create a new project
npx sv create my-app
```

To recreate this project with the same configuration:

```sh
# recreate this project
pnpm dlx sv@1.11.0 create --template minimal --types ts --add tailwindcss="plugins:none" --install pnpm invent
```

## Adding features

Add features to your project with `sv add`:

```sh
npx sv add
```

For example, to add Tailwind CSS:

```sh
npx sv add tailwindcss
```

## Developing

Once you've created a project and installed dependencies with `npm install` (or `pnpm install` or `yarn`), start a development server:

```sh
pnpm run dev

# or start the server and open the app in a new browser tab
pnpm run dev -- --open
```

## Building

To create a production version of your app:

```sh
pnpm run build
```

You can preview the production build with `npm run preview`.

> To deploy your app, you may need to install an [adapter](https://svelte.dev/docs/kit/adapters) for your target environment.
