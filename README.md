# CheckThePulse Community Workers

Donate or sell your server resources to run monitoring checks for the CheckThePulse platform. Run checks from your own infrastructure and earn rewards.

## How It Works

Community workers are external machines that help run CheckThePulse's monitoring checks (HTTP, Ping, TCP, DNS). You provide compute resources; the platform assigns you non-sensitive checks. Your machine runs a lightweight agent that polls for jobs, executes them, and reports results.

## Sign Up

1. Go to **[checkthepulse.xyz/settings/workers](https://checkthepulse.xyz/settings/workers)**
2. Click **"Generate Worker Token"** — give it a label so you know which server it belongs to
3. Copy the token (it's shown only once)
4. Run the install command on your server

## Quick Install

```bash
curl -sSL https://checkthepulse.xyz/install.sh | bash
```

The script will prompt you for:
- **Token** — from the web UI
- **API URL** — default: `https://checkthepulse.xyz`
- **Public IP or Domain** — how the platform reaches your worker
- **Worker name** — defaults to hostname
- **Region** — auto-detected from your IP

## Manual Installation

```bash
# Prerequisites: Node.js >= 18
git clone https://github.com/checkthepulse/ctp-community-workers.git ~/.ctp-worker
cd ~/.ctp-worker
npm install --production
npm run build

# Configure
cat > ~/.ctp-worker/config.json <<-EOF
{
  "token": "YOUR_TOKEN",
  "apiUrl": "https://checkthepulse.xyz",
  "publicIp": "1.2.3.4",
  "domain": "worker1.example.com",
  "name": "my-worker",
  "region": "auto"
}
EOF

# Run
node dist/index.js
```

## Configuration

| Variable | CLI Flag | Env Var | Description |
|---|---|---|---|
| `token` | `--token` | `CTP_TOKEN` | Worker authentication token |
| `apiUrl` | `--api-url` | `CTP_API_URL` | CheckThePulse API URL |
| `publicIp` | `--public-ip` | `CTP_PUBLIC_IP` | Public IPv4 address |
| `domain` | `--domain` | `CTP_DOMAIN` | Public domain name |
| `name` | `--name` | `CTP_NAME` | Human-readable worker name |
| `region` | `--region` | `CTP_REGION` | Region (auto-detected) |

Config is loaded from (in order of precedence):
1. CLI flags
2. Environment variables
3. `~/.ctp-worker/config.json`

## Check Status

```bash
systemctl status ctp-community-worker
journalctl -u ctp-community-worker -f --lines 50
```

## Uninstall

```bash
# Stop and remove systemd service
sudo systemctl stop ctp-community-worker
sudo systemctl disable ctp-community-worker
sudo rm /etc/systemd/system/ctp-community-worker.service
sudo systemctl daemon-reload

# Remove worker data
rm -rf ~/.ctp-worker

# Remove global package if installed via npm
npm uninstall -g @checkthepulse/community-worker
```

## Security

- **Sandboxed execution**: All check scripts run in an isolated VM with 5s CPU limit and 128MB memory cap
- **Token rotation**: Regenerate tokens from the web UI at any time; old tokens are immediately invalidated
- **Least privilege**: Workers only have access to non-sensitive check types (HTTP, Ping, TCP, DNS)
- **Rate limited**: Max 10 jobs per poll cycle, lower priority than internal workers
- **Auto-disable**: Workers that miss heartbeats for 60s are automatically disabled

## Supported Check Types

| Type | Description |
|---|---|
| `http` | HTTP/HTTPS request with timing breakdown (DNS, TCP, TLS, TTFB) |
| `ping` | ICMP echo with latency and packet loss |
| `tcp` | TCP connection timing |
| `dns` | DNS resolution timing |
| `ssl` | TLS certificate expiry check |
| `keyword` | HTTP request + body content search |
| `port` | TCP port reachability |

## License

MIT
