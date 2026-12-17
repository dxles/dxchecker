# Deploying to your domain via GitHub

Flow: `git push` -> GitHub Actions -> SSH into your server -> `git pull` + `pm2 reload`.

## 0) Requirements
- A VPS (DigitalOcean/Hetzner/any Ubuntu 22.04+) with a public IP
- Your domain's DNS A record pointed at that IP
- Node.js 20+ and git on the VPS

## 1) One-time server setup (run ON THE VPS)
```bash
sudo apt update && sudo apt install -y nginx git
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo bash -
sudo apt install -y nodejs
sudo npm install -g pm2

sudo mkdir -p /var/www/noir-checker
sudo chown $USER:$USER /var/www/noir-checker
cd /var/www/noir-checker
git clone <your-github-repo-url> .
npm install
npm run genkey
pm2 start ecosystem.config.cjs
pm2 save
pm2 startup
```

## 2) Nginx + HTTPS
```bash
sudo cp nginx.conf.example /etc/nginx/sites-available/noir-checker
sudo sed -i 's/yourdomain.com/YOUR_REAL_DOMAIN/' /etc/nginx/sites-available/noir-checker
sudo ln -s /etc/nginx/sites-available/noir-checker /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo apt install -y certbot python3-certbot-nginx
sudo certbot --nginx -d YOUR_REAL_DOMAIN
```

## 3) Auto-deploy from GitHub
Repo -> Settings -> Secrets and variables -> Actions -> add:
- `DEPLOY_HOST` = VPS IP
- `DEPLOY_USER` = SSH username
- `DEPLOY_SSH_KEY` = a dedicated deploy key's **private** half
  (`ssh-keygen -t ed25519 -f deploy_key -N ""`, put `deploy_key.pub` in the VPS's `~/.ssh/authorized_keys`)

Every push to `main` now deploys automatically.

## 4) Day to day
- Logs: `pm2 logs noir-checker`
- Manual deploy: SSH in, run `./deploy.sh`
- New keys: `npm run genkey` or the Admin page

## Never commit these
`keys.json`, `data/`, `proxies.txt` are gitignored — they hold access keys, saved hits, and
webhook/Telegram secrets.
