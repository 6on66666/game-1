# Gridline online lobby

A static HTML/CSS/JavaScript racing lobby using Supabase Realtime Presence. Players can create a room, share its code or invite link, and see friends join without creating player accounts.

This is a lobby starter, not a racing game yet: it does not simulate cars or synchronize a race. Room state is temporary and exists while at least one player is connected.

## Configure Supabase

1. Create a project at [supabase.com](https://supabase.com/).
2. In the project dashboard, open **Connect** and copy the project URL and **publishable key**.
3. Paste them into `config.js`:

   ```js
   window.GRIDLINE_CONFIG = {
     supabaseUrl: "https://YOUR-PROJECT-REF.supabase.co",
     supabasePublishableKey: "sb_publishable_YOUR_KEY",
   };
   ```

4. Make sure Realtime public channels are allowed in the project's Realtime settings. The lobby intentionally uses public channels so players do not need to sign in.

The publishable key is designed to be included in browser code. Never put a Supabase secret or `service_role` key in this project. Room codes are invitations, not secure access controls; do not share sensitive information through the lobby.

## Run locally

Open `index.html` with a local static web server or use VS Code's Live Server extension. The service URL must be HTTPS or localhost for browser features to work reliably. Configure Supabase first; rooms are shared through Supabase, not through your computer.

## Publish on GitHub Pages

1. Upload the root-level `index.html`, `styles.css`, `app.js`, and `config.js` files to a GitHub repository.
2. In the repository, open **Settings → Pages**.
3. Select **Deploy from a branch**, choose `main` and `/(root)`, then save.
4. Open the published Pages URL and share it with friends.

Supabase keeps the realtime service online independently of your computer. A room only exists while its host is connected. Players do not need GitHub or Supabase accounts.
