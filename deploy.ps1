$ErrorActionPreference = "Continue"

# Refresh PATH so newly installed gh and rclone are available
$env:Path = [System.Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path","User")

$ProjectDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $ProjectDir

Write-Host "`n=== [1/4] Login Google Drive (rclone) ===" -ForegroundColor Cyan
$hasGdrive = (rclone listremotes 2>$null) -contains "gdrive:"
if (-not $hasGdrive) {
    Write-Host "Browser akan terbuka untuk login Google Drive..."
    rclone config create gdrive drive
    if ($LASTEXITCODE -ne 0) {
        Write-Host "Gagal login Google Drive. Coba jalankan ulang atau cek firewall." -ForegroundColor Red
        exit 1
    }
}
$rcloneConf = (rclone config show gdrive | Out-String).Trim()
Write-Host "Google Drive OK!" -ForegroundColor Green

Write-Host "`n=== [2/4] Login GitHub & Buat Repo ===" -ForegroundColor Cyan
gh auth status 2>$null | Out-Null
if ($LASTEXITCODE -ne 0) {
    gh auth login -p https -w -s "repo,workflow"
}

$ghUser = (gh api user --jq ".login").Trim()
$ghEmail = "$ghUser@users.noreply.github.com"

if (-not (git config user.name)) { git config user.name "$ghUser" }
if (-not (git config user.email)) { git config user.email "$ghEmail" }

$status = git status --porcelain
if ($status) {
    git add .gitignore .github/ src/sync_tiktok.py web/ accounts.json requirements.txt SETUP.md deploy.ps1
    git commit -m "Deploy TikTok to Google Drive Sync"
}

$repoName = "tiktok-gdrive-sync"
$repoFull = "$ghUser/$repoName"
$exists = gh repo view $repoFull 2>$null
if ($LASTEXITCODE -ne 0) {
    gh repo create $repoFull --public --source=. --remote=origin --push
} else {
    if (-not (git remote get-url origin 2>$null)) {
        git remote add origin "https://github.com/$repoFull.git"
    }
    git push -u origin main
}
Write-Host "Repo GitHub siap: https://github.com/$repoFull" -ForegroundColor Green

Write-Host "`n=== [3/4] Pasang Secret & Izin Workflow ===" -ForegroundColor Cyan
$rcloneConf | gh secret set RCLONE_CONF -R $repoFull
gh api -X PUT "repos/$repoFull/actions/permissions/workflow" -f default_workflow_permissions=write | Out-Null
$ghToken = (gh auth token).Trim()
Write-Host "Secret RCLONE_CONF & izin workflow aktif!" -ForegroundColor Green

Write-Host "`n=== [4/4] Deploy Web ke Cloudflare Pages ===" -ForegroundColor Cyan
npx --yes wrangler login
npx --yes wrangler pages project create $repoName --production-branch=main 2>$null
npx --yes wrangler pages deploy web --project-name=$repoName

Write-Host "`n==========================================" -ForegroundColor Green
Write-Host "SELESAI! Buka link Cloudflare Pages di atas." -ForegroundColor Green
Write-Host "Isi di Web Dashboard (1. Koneksi GitHub):" -ForegroundColor Yellow
Write-Host "  Repo  : $repoFull"
Write-Host "  Token : $ghToken"
Write-Host "==========================================" -ForegroundColor Green
