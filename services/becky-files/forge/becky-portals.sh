#!/usr/bin/env bash
# Becky's web invoices (issue #258). On forge: the invoices that never come by email (Setapp, shadcnblocks,
# Raster, Paper, Cloudflare, AppSumo and, from the 6th, Stripe's fee invoice) are downloaded by the month-end tool's hidden browser
# (/work/dev/ovs/end-of-month-paperwork, `uv run eom portal`, with the billing logins kept in
# ~/.config/ovs/billing-browser) and put into the month's folder on Proton Drive, in
# "Facturi Primite/<provider>", where Becky counts them. Nothing opens on the screen.
#
#   services/becky-files/forge/becky-portals.sh [--dry-run] [--into "<folder>"] [YYYY-MM]   (default: last month)
#
# --into: another folder under the root to put them in, for a test ("Test Becky/Octombrie 2026"); the bank files
# are still read from the month's own folder.
#
# Run by becky-portals.timer on the 2nd and the 8th at 08:30, before Becky's routines at 09:00.
# Only adds files: an upload of a name already in the folder is skipped, and a portal whose provider folder
# already holds a PDF (Ovi or Becky put it there) is not fetched at all, so the folder never has it twice. A login that has lapsed shows on the
# desktop with the command that fixes it.
set -euo pipefail

EOM=/work/dev/ovs/end-of-month-paperwork
SERVER=root@159.195.35.169
PD=/srv/becky-files/proton-drive/current/proton-drive
ROOT="/my-files/*Sorted/ROVST Export Contabilitate"
PROFILE="$HOME/.config/ovs/billing-browser"
LUNI=(Ianuarie Februarie Martie Aprilie Mai Iunie Iulie August Septembrie Octombrie Noiembrie Decembrie)
# portal | words in the bank line (as in prompts/becky/instructions.md)
PORTALS=("setapp|MACPAW|SETAPP" "shadcnblocks|SHADCNBLOCKS" "raster|RASTER" "paper|PAPER\\.DESIGN" "cloudflare|CLOUDFLARE"
         "appsumo|APPSUMO")
# portal → its provider folder in Facturi Primite (as the month-end tool names them)
declare -A FOLDER=([setapp]="MacPaw Setapp" [shadcnblocks]="ShadCN Blocks" [raster]="Raster" [paper]="Paper.design"
                   [cloudflare]="Cloudflare" [appsumo]="AppSumo" [stripe-tax]="Stripe")
# portal → its name in the month-end tool's login wizard
declare -A LOGIN=([setapp]="Setapp" [shadcnblocks]="shadcnblocks" [raster]="Raster" [paper]="Paper"
                  [cloudflare]="Cloudflare" [appsumo]="AppSumo" [stripe-tax]="Stripe")

dry=0
month=""
into=""
while (($#)); do
  case $1 in
    --dry-run) dry=1 ;;
    --into) into=${2:?--into needs a folder}; shift ;;
    [0-9][0-9][0-9][0-9]-[0-9][0-9]) month=$1 ;;
    *) echo "usage: $0 [--dry-run] [--into \"<folder>\"] [YYYY-MM]" >&2; exit 2 ;;
  esac
  shift
done
[[ -n $month ]] || month=$(date -d "$(date +%Y-%m-01) -1 day" +%Y-%m)
y=${month%-*}; m=$((10#${month#*-}))
folder="${LUNI[m - 1]} $y"
dest=${into:-$folder}
[[ $dest != /* && $dest != *..* ]] || { echo "--into is a folder under the root" >&2; exit 2; }

say() { echo "becky-portals: $*"; }
tell() {  # a desktop notice (not a window), and the journal
  say "$*"
  command -v notify-send >/dev/null && notify-send -a "Becky" "Becky's web invoices" "$*" 2>/dev/null || true
}
# The Proton CLI on the server, as Becky's file service's user (its session).
remote_pd='runuser -u becky-files -- env -i HOME=/var/lib/becky-files PATH=/usr/bin:/bin PROTON_DRIVE_CREDENTIALS_STORE=pass '"$PD"

failed=() lapsed=()
tmp=$(mktemp -d)
# The notices go out however the run ends (a failed upload included), and the run keeps its exit status.
finish() {
  local status=$?
  rm -rf "$tmp"
  ((${#lapsed[@]})) && tell "The billing login has lapsed for: ${lapsed[*]}. Sign in again: $EOM/setup/login-wizard.sh ${lapsed[*]}"
  ((${#failed[@]})) && tell "Could not fetch: ${failed[*]} (journalctl --user -u becky-portals). Becky lists them as missing."
  ((status)) && tell "Stopped with an error (journalctl --user -u becky-portals); Becky lists what is missing."
  exit "$status"
}
trap finish EXIT
mkdir -p "$tmp/$folder/Facturi Primite"

# The bank files of the month, for the payment dates the tool looks for (it reads them from its month folder).
for sub in "Lista Tranzactii" "Extrase Cont"; do
  ssh -o BatchMode=yes "$SERVER" "d=\$(mktemp -d) && chown becky-files \"\$d\" && $remote_pd filesystem download $(printf %q "$ROOT/$folder/$sub") \"\$d\" >/dev/null 2>&1; tar -C \"\$d\" -cf - . ; rm -rf \"\$d\"" \
    | tar -C "$tmp/$folder" -xf - 2>/dev/null || true
done
# One CSV per account (RON and EUR): a payment can be in either.
mapfile -t csvs < <(find "$tmp/$folder/Lista Tranzactii" -iname '*.csv' 2>/dev/null || true)
if ((${#csvs[@]} == 0)) || [[ -z $(find "$tmp/$folder/Extrase Cont" -iname '*.pdf' 2>/dev/null | head -n1) ]]; then
  say "$folder: the bank files are not in its folder on Proton Drive yet; nothing to fetch"
  exit 0
fi

want=()
for p in "${PORTALS[@]}"; do
  IFS='|' read -r name words <<<"$p"
  grep -qiE "$words" "${csvs[@]}" && want+=("$name")
done
# Stripe's fee invoice for M comes out around the 6th of the next month.
if [[ $(date +%Y%m%d) -ge $(date -d "$y-$(printf %02d "$m")-01 +1 month +5 days" +%Y%m%d) ]]; then
  want+=("stripe-tax")
fi
if ((${#want[@]} == 0)); then
  say "$folder: no payment to a billing website this month"
  exit 0
fi
# Already there (Ovi gave it to Becky, or an earlier run fetched it): not fetched again.
has_pdf() {
  ssh -o BatchMode=yes "$SERVER" "$remote_pd filesystem list $(printf %q "$ROOT/$dest/Facturi Primite/$1") --json 2>/dev/null" \
    | grep -qi '\.pdf"'
}
left=()
for name in "${want[@]}"; do
  if has_pdf "${FOLDER[$name]}"; then
    say "$name: $dest/Facturi Primite/${FOLDER[$name]} already has its PDF; not fetched"
  else
    left+=("$name")
  fi
done
want=("${left[@]}")
if ((${#want[@]} == 0)); then
  say "$folder: every web invoice is already in its folder"
  exit 0
fi
if ((dry)); then
  say "$folder: would fetch ${want[*]} and put them in $dest/Facturi Primite on Proton Drive"
  exit 0
fi

# A lock left by a browser that is gone (a crash, a closed laptop) is not a browser that is open.
if lock=$(readlink "$PROFILE/SingletonLock" 2>/dev/null); then
  pid=${lock##*-}
  if [[ ${lock%-*} == "$(hostname)" ]] && ! kill -0 "$pid" 2>/dev/null; then
    rm -f "$PROFILE/SingletonLock" "$PROFILE/SingletonCookie" "$PROFILE/SingletonSocket"
  fi
fi

for name in "${want[@]}"; do
  if out=$(cd "$EOM" && EOM_ROOT="$tmp" timeout 300 uv run --quiet eom portal "$name" --month "$month" 2>&1); then
    say "$name: $(tail -n1 <<<"$out")"
  elif grep -q "not logged in" <<<"$out"; then
    lapsed+=("${LOGIN[$name]}")
  else
    failed+=("$name")
    say "$name failed: $(grep -v '^ ' <<<"$out" | tail -n2 | tr '\n' ' ' | cut -c1-300)"
  fi
done

# Into the month's folder on Proton Drive: each provider's folder made when missing, uploads never replace.
shopt -s nullglob
files=("$tmp/$folder/Facturi Primite"/*/*.pdf)
if ((${#files[@]})); then
  tar -C "$tmp/$folder/Facturi Primite" -cf - . | ssh -o BatchMode=yes "$SERVER" "
    set -e; d=\$(mktemp -d); trap 'rm -rf \"\$d\"' EXIT; tar -C \"\$d\" -xf -; chown -R becky-files \"\$d\"
    base=$(printf %q "$ROOT"); path=$(printf %q "$dest/Facturi Primite"); IFS=/
    for part in \$path; do  # split on / only
      $remote_pd filesystem create-folder \"\$base\" \"\$part\" >/dev/null 2>&1 || true; base=\"\$base/\$part\"
    done; unset IFS; base=\"\${base%/Facturi Primite}\"
    for dir in \"\$d\"/*/; do
      prov=\$(basename \"\$dir\")
      $remote_pd filesystem create-folder \"\$base/Facturi Primite\" \"\$prov\" >/dev/null 2>&1 || true
      for f in \"\$dir\"*.pdf; do
        $remote_pd filesystem upload \"\$f\" \"\$base/Facturi Primite/\$prov\" -f skip -t >/dev/null
        echo \"becky-portals: \$prov/\$(basename \"\$f\") is in \$path\"
      done
    done"
fi
