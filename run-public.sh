#!/usr/bin/env bash
# TAO Gateway: put it on the internet so anyone can open it, with HTTPS.
#
#   Start (address = this server's IP):     bash run-public.sh
#   Start with your own domain (better):    bash run-public.sh wallet.example.com
#   Is it running?                          bash run-public.sh status
#   Stop:                                   bash run-public.sh stop
#   Check everything without starting:      bash run-public.sh check [domain]
#
# Run it on a server that has a public IP address (a VPS / cloud server).
# Ports 80 and 443 must be open to the internet (in your cloud provider's
# firewall too). It keeps running after you close the terminal. After the
# server restarts, run this script again.
#
# It downloads the Caddy web server once (into .server/, checked against a
# fixed checksum). Caddy gets and renews the HTTPS certificate by itself.

set -euo pipefail

CADDY_VERSION="2.11.9"
caddy_sha512() {   # from caddy_2.11.9_checksums.txt on the Caddy GitHub release
  case "$1" in
    linux_amd64) echo 0e85544340290a16ce4bfb76fe7d65e9de1bf3a6e67f5ccfff30b30d27ea4c73e078077b7bf3e58ae60b6b12e44327705287059c775bca5782e8ee85ea7edd75 ;;
    linux_arm64) echo 9e5e76d7888542924de2c25353ae87c5f77e2a22c5b1198633cae13688922282e05383d142599205c88d8d80eee5e967d291214d7abce4835329a191b20dd6e0 ;;
    mac_amd64)   echo c36155058098d916a2f3049be3ade6ccb0a1cb0cf3cb50ee8806ea67d5249e567cf053024a5a4d2d50df5ec338c84c52aae1dfb147dfc62cabe1574a36d39282 ;;
    mac_arm64)   echo 166a8fdd183dc597ebe3a12d71e2e8eb313ab673ae8d3e286cb92bb0078d04233c23347543f7d7e8285b44136416e6718b0d106afe973de8ede4d81b6809c6bb ;;
    *) return 1 ;;
  esac
}

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SELF="$DIR/$(basename "${BASH_SOURCE[0]}")"
STATE="$DIR/.server"
BIN="$STATE/bin/caddy"
CADDYFILE="$STATE/Caddyfile"
PIDFILE="$STATE/caddy.pid"
LOG="$STATE/caddy.log"
ADDR_FILE="$STATE/address"   # the public address used last time

say()  { printf '%s\n' "$*"; }
warn() { printf '\n[!] %s\n' "$*"; }
fail() { printf '\n[x] %s\n\n' "$*" >&2; exit 1; }

is_ipv4()   { [[ "$1" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]]; }
is_domain() { [[ "$1" =~ ^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$ ]]; }

is_running() {
  [ -f "$PIDFILE" ] || return 1
  local pid; pid="$(cat "$PIDFILE" 2>/dev/null || true)"
  [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null
}

saved_address() { cat "$ADDR_FILE" 2>/dev/null || true; }

# Asks the site for its page the way a visitor would (over HTTPS, checking the
# certificate), but through this machine, so it also works before DNS spreads.
https_works() {
  local addr="$1" code
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 6 \
          --connect-to "$addr:443:127.0.0.1:443" "https://$addr/" 2>/dev/null || true)"
  [ "$code" = "200" ]
}

need_root() {
  if [ "$(uname -s)" = "Linux" ] && [ "$(id -u)" -ne 0 ]; then
    command -v sudo >/dev/null 2>&1 || fail "Run this script as root: the web ports 80 and 443 need it."
    say "The web ports 80 and 443 need administrator rights. Asking for your password (sudo)..."
    exec sudo bash "$SELF" "$@"
  fi
}

# ---------- stop / status ----------
cmd_stop() {
  if ! is_running; then
    rm -f "$PIDFILE"
    say "TAO Gateway is not running."
    return 0
  fi
  local pid; pid="$(cat "$PIDFILE")"
  kill "$pid" 2>/dev/null || true
  for _ in $(seq 1 40); do kill -0 "$pid" 2>/dev/null || break; sleep 0.25; done
  kill -0 "$pid" 2>/dev/null && kill -9 "$pid" 2>/dev/null || true
  rm -f "$PIDFILE"
  say "TAO Gateway stopped. The site is offline."
}

cmd_status() {
  local addr; addr="$(saved_address)"
  if ! is_running; then
    say "TAO Gateway is NOT running.  Start it with:  bash run-public.sh"
    return 1
  fi
  if https_works "$addr"; then
    say "TAO Gateway is running and online at:  https://$addr"
  else
    say "TAO Gateway is running, but https://$addr does not answer yet."
    say "If this lasts more than a few minutes, see the end of the log:  $LOG"
    tail -n 5 "$LOG" 2>/dev/null | sed 's/^/    /' || true
  fi
}

# ---------- helpers for start ----------
platform() {
  local os arch
  case "$(uname -s)" in
    Linux) os=linux ;;
    Darwin) os=mac ;;
    *) fail "This script runs on Linux or macOS servers only." ;;
  esac
  case "$(uname -m)" in
    x86_64|amd64) arch=amd64 ;;
    aarch64|arm64) arch=arm64 ;;
    *) fail "This computer's processor type ($(uname -m)) is not supported by this script." ;;
  esac
  echo "${os}_${arch}"
}

sha512_of() {
  if command -v sha512sum >/dev/null 2>&1; then sha512sum "$1" | awk '{print $1}'
  else shasum -a 512 "$1" | awk '{print $1}'
  fi
}

install_caddy() {
  if [ -x "$BIN" ] && "$BIN" version 2>/dev/null | grep -q "^v$CADDY_VERSION "; then return 0; fi
  command -v curl >/dev/null 2>&1 || fail "curl is not installed. On Ubuntu/Debian:  sudo apt install curl"
  command -v tar  >/dev/null 2>&1 || fail "tar is not installed. On Ubuntu/Debian:  sudo apt install tar"
  local plat want got tmp url
  plat="$(platform)"
  want="$(caddy_sha512 "$plat")"
  url="https://github.com/caddyserver/caddy/releases/download/v${CADDY_VERSION}/caddy_${CADDY_VERSION}_${plat}.tar.gz"
  say "Downloading the Caddy web server $CADDY_VERSION (one time only)..."
  tmp="$(mktemp -d)"
  if ! curl -fsSL --retry 3 --max-time 300 -o "$tmp/caddy.tar.gz" "$url"; then
    rm -rf "$tmp"; fail "Could not download Caddy. Check this server's internet connection and try again."
  fi
  got="$(sha512_of "$tmp/caddy.tar.gz")"
  if [ "$got" != "$want" ]; then
    rm -rf "$tmp"; fail "The downloaded Caddy file failed its safety check, so it was deleted and not used. Try again later."
  fi
  tar --no-same-owner -xzf "$tmp/caddy.tar.gz" -C "$tmp" caddy
  mkdir -p "$STATE/bin"
  mv "$tmp/caddy" "$BIN"
  chmod 755 "$BIN"
  rm -rf "$tmp"
}

public_ip() {
  local svc ip
  for svc in https://api.ipify.org https://checkip.amazonaws.com https://ifconfig.me/ip; do
    ip="$(curl -4 -fsS --max-time 8 "$svc" 2>/dev/null | tr -d '[:space:]' || true)"
    if is_ipv4 "$ip"; then echo "$ip"; return 0; fi
  done
  return 1
}

ip_is_on_this_machine() {
  if command -v ip >/dev/null 2>&1; then ip -o -4 addr show 2>/dev/null | grep -qF "inet $1/"
  else ifconfig 2>/dev/null | grep -qF "inet $1 "
  fi
}

resolve_v4() {
  if command -v getent >/dev/null 2>&1; then getent ahostsv4 "$1" 2>/dev/null | awk '{print $1}' | sort -u
  elif command -v dig >/dev/null 2>&1; then dig +short A "$1" 2>/dev/null | grep -E '^[0-9.]+$' | sort -u
  fi
}

port_in_use() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }

who_uses_port() {
  if command -v ss >/dev/null 2>&1; then
    ss -Hltnp "( sport = :$1 )" 2>/dev/null | grep -o 'users:(("[^"]*"' | head -1 | sed 's/users:(("//;s/"$//'
  elif command -v lsof >/dev/null 2>&1; then
    lsof -nP -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | awk 'NR==2{print $1}'
  fi
}

open_firewall() {
  if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q "Status: active"; then
    say "Opening ports 80 and 443 in this server's firewall (ufw)..."
    ufw allow 80/tcp >/dev/null && ufw allow 443/tcp >/dev/null
  fi
  if command -v firewall-cmd >/dev/null 2>&1 && firewall-cmd --state >/dev/null 2>&1; then
    say "Opening ports 80 and 443 in this server's firewall (firewalld)..."
    firewall-cmd --quiet --permanent --add-service=http --add-service=https && firewall-cmd --quiet --reload
  fi
}

write_caddyfile() {
  local addr="$1" mode="$2" tls_block="" sni=""
  if [ "$mode" = "ip" ]; then
    # Let's Encrypt gives certificates for an IP address only as short-lived
    # (about 6 days). Caddy renews them by itself while it runs.
    sni="	default_sni $addr"
    tls_block="	tls {
		issuer acme {
			profile shortlived
		}
	}"
  fi
  mkdir -p "$STATE"
  cat >"$CADDYFILE" <<EOF
# Written by run-public.sh. Edit run-public.sh instead: this file is replaced on every start.
{
	admin off
$sni
	log {
		output file "$LOG"
	}
}

(site) {
	root * "$DIR"
	# Serve only the page itself, never .git, .server or the scripts.
	@private not path / /index.html /assets/* /vendor/*
	respond @private 404
	encode zstd gzip
	file_server
	header {
		Content-Security-Policy "frame-ancestors 'none'"
		X-Frame-Options "DENY"
		X-Content-Type-Options "nosniff"
		Referrer-Policy "no-referrer"
		Strict-Transport-Security "max-age=31536000"
		-Server
	}
}

$addr {
$tls_block
	import site
}
EOF
}

# ---------- start / check ----------
cmd_start() {
  local action="$1" want="$2" mode="" addr="" ip="" old
  [ -f "$DIR/index.html" ] || fail "index.html is missing next to this script. Run it from the TAO Gateway folder."
  command -v curl >/dev/null 2>&1 || fail "curl is not installed. On Ubuntu/Debian:  sudo apt install curl"

  # Clean up what the user typed: "https://Wallet.Example.com/" -> "wallet.example.com"
  want="${want#http://}"; want="${want#https://}"; want="${want%%/*}"; want="${want%%:*}"
  want="$(printf '%s' "$want" | tr '[:upper:]' '[:lower:]')"
  old="$(saved_address)"

  if is_running; then
    if [ -z "$want" ] || [ "$want" = "$old" ]; then
      say "TAO Gateway is already running."
      cmd_status || true
      return 0
    fi
    fail "TAO Gateway is already running at https://$old
    To move it to $want, first stop it:  bash run-public.sh stop"
  fi

  # Which address: a domain you typed, an IP you typed, the one used last time, or this server's IP.
  if [ -n "$want" ] && [ "$want" != "ip" ]; then
    if is_ipv4 "$want"; then mode=ip; addr="$want"
    elif is_domain "$want"; then mode=domain; addr="$want"
    else fail "\"$want\" is not a domain name. Example:  bash run-public.sh wallet.example.com"
    fi
  elif [ -z "$want" ] && [ -n "$old" ] && ! is_ipv4 "$old"; then
    mode=domain; addr="$old"
  else
    mode=ip
  fi

  say "Finding this server's public IP address..."
  ip="$(public_ip)" || fail "Could not find this server's public IP address. Is it connected to the internet?"
  [ "$mode" = "ip" ] && [ -z "$addr" ] && addr="$ip"

  if ! ip_is_on_this_machine "$ip"; then
    warn "The public IP $ip is not on this machine itself (it is behind a router or a cloud NAT).
    That works only if ports 80 and 443 on $ip are forwarded/open to this machine.
    On a home computer this usually means changing router settings; a cloud server is easier."
  fi

  if [ "$mode" = "domain" ]; then
    local found; found="$(resolve_v4 "$addr" | tr '\n' ' ' | sed 's/ *$//' || true)"
    if [ -z "$found" ]; then
      fail "The domain $addr does not point anywhere yet.
    At your domain provider, add a DNS record:   type A,  name ${addr%%.*} (or the full $addr),  value $ip
    Wait a few minutes, then run this script again."
    fi
    if ! printf ' %s ' "$found" | grep -qF " $ip "; then
      fail "The domain $addr points to $found, but this server is $ip.
    At your domain provider, set its A record to  $ip  (if you use Cloudflare, set it to \"DNS only\", grey cloud).
    Wait a few minutes, then run this script again."
    fi
  fi

  # The browser saves wallets per page address. A new address = wallets made
  # at the old one do not show up there.
  if [ -n "$old" ] && [ "$old" != "$addr" ]; then
    warn "Last time the site was at  https://$old
    Now it would be at           https://$addr
    Wallets that people created at the old address are saved in their browsers
    under that address and will NOT show up at the new one. (They can still
    restore them from their 12-word phrase with another wallet app.)"
    if [ "$action" = "start" ]; then
      if [ -t 0 ]; then
        local ans; read -r -p "    Switch to the new address anyway? [y/N] " ans
        [[ "$ans" =~ ^[Yy] ]] || fail "Nothing changed."
      else
        fail "Run this in a terminal to confirm the address change."
      fi
    fi
  fi

  local p user
  for p in 80 443; do
    if port_in_use "$p"; then
      user="$(who_uses_port "$p" || true)"
      fail "Port $p is already used by another program${user:+ ($user)}. A web server may already be running here.
    Stop that program first, then run this script again."
    fi
  done

  install_caddy
  write_caddyfile "$addr" "$mode"
  if ! out="$(XDG_DATA_HOME="$STATE/data" XDG_CONFIG_HOME="$STATE/config" \
               "$BIN" validate --config "$CADDYFILE" --adapter caddyfile 2>&1)"; then
    fail "The web server settings are not valid:
$(printf '%s\n' "$out" | tail -n 5)"
  fi

  if [ "$action" = "check" ]; then
    say ""
    say "Check passed. \"bash run-public.sh${want:+ $want}\" would put the site at:  https://$addr"
    [ "$mode" = "ip" ] && say "Remember: ports 80 and 443 must also be open in your cloud provider's firewall."
    return 0
  fi

  open_firewall

  say "Starting the web server..."
  mkdir -p "$STATE"
  if ! XDG_DATA_HOME="$STATE/data" XDG_CONFIG_HOME="$STATE/config" \
       "$BIN" start --config "$CADDYFILE" --adapter caddyfile --pidfile "$PIDFILE" >>"$LOG" 2>&1; then
    fail "The web server did not start. Last lines of its log ($LOG):
$(tail -n 8 "$LOG")"
  fi
  printf '%s\n' "$addr" >"$ADDR_FILE"

  say "Getting the HTTPS certificate. This usually takes 10 to 60 seconds..."
  local ok=0
  for _ in $(seq 1 60); do
    is_running || fail "The web server stopped. Last lines of its log ($LOG):
$(tail -n 8 "$LOG")"
    if https_works "$addr"; then ok=1; break; fi
    sleep 2
  done

  say ""
  if [ "$ok" = 1 ]; then
    say "============================================================"
    say "  TAO Gateway is online. Anyone can open it at:"
    say ""
    say "      https://$addr"
    say "============================================================"
  else
    warn "The site is started, but the HTTPS certificate is not ready yet.
    Most often this means ports 80 and 443 are closed in your cloud provider's
    firewall (\"security group\" / \"firewall rules\"). Open TCP 80 and 443 to
    everyone there. The server keeps trying by itself; check again with:
        bash run-public.sh status
    Last log lines:"
    grep -iE '"level":"error"|error' "$LOG" 2>/dev/null | tail -n 3 | cut -c1-400 | sed 's/^/        /' || true
  fi
  say ""
  say "It keeps running after you close this window."
  say "Stop it:                  bash run-public.sh stop"
  say "After a server restart:   bash run-public.sh"
  if [ "$mode" = "ip" ]; then
    say ""
    say "Note: this address is the server's IP. Wallets are saved in each visitor's"
    say "browser under the page address, so if the IP changes or you later move to a"
    say "domain, wallets made here will not show up at the new address. For a lasting"
    say "address, use your own domain from the start:  bash run-public.sh wallet.example.com"
  fi
}

usage() { sed -n '2,17p' "$SELF" | sed 's/^# \{0,1\}//'; }

case "${1:-}" in
  -h|--help|help) usage ;;
  stop)   need_root "$@"; cmd_stop ;;
  status) need_root "$@"; cmd_status ;;
  check)  need_root "$@"; cmd_start check "${2:-}" ;;
  *)      need_root "$@"; cmd_start start "${1:-}" ;;
esac
