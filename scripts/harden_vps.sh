#!/usr/bin/env bash
set -euo pipefail

echo "[1/6] Installing and configuring Fail2ban..."
if ! command -v fail2ban-server >/dev/null 2>&1; then
  sudo apt-get update -y && sudo apt-get install -y fail2ban
fi
sudo cp /etc/fail2ban/jail.conf /etc/fail2ban/jail.local 2>/dev/null || true
sudo systemctl enable fail2ban || true
sudo systemctl restart fail2ban || true
sudo fail2ban-client status sshd || true

echo "[2/6] Hardening SSH daemon safely..."
sudo sed -i 's/^#*PermitEmptyPasswords.*/PermitEmptyPasswords no/' /etc/ssh/sshd_config 2>/dev/null || true
sudo sed -i 's/^#*MaxAuthTries.*/MaxAuthTries 5/' /etc/ssh/sshd_config 2>/dev/null || true
sudo sed -i 's/^#*LoginGraceTime.*/LoginGraceTime 30/' /etc/ssh/sshd_config 2>/dev/null || true
sudo sed -i 's/^#*ClientAliveInterval.*/ClientAliveInterval 300/' /etc/ssh/sshd_config 2>/dev/null || true
sudo sed -i 's/^#*ClientAliveCountMax.*/ClientAliveCountMax 2/' /etc/ssh/sshd_config 2>/dev/null || true
sudo sshd -t && (sudo systemctl reload ssh || sudo systemctl reload sshd || true)

echo "[3/6] Hardening Linux Kernel memory & filesystem security..."
cat << 'SYSEOF' | sudo tee /etc/sysctl.d/99-security-hardening.conf
kernel.randomize_va_space = 2
kernel.dmesg_restrict = 1
kernel.yama.ptrace_scope = 1
fs.protected_hardlinks = 1
fs.protected_symlinks = 1
fs.protected_fifos = 2
fs.protected_regular = 2
net.ipv4.conf.all.accept_redirects = 0
net.ipv4.conf.default.accept_redirects = 0
net.ipv4.conf.all.send_redirects = 0
net.ipv4.conf.default.send_redirects = 0
net.ipv4.conf.all.accept_source_route = 0
net.ipv4.conf.default.accept_source_route = 0
net.ipv4.icmp_echo_ignore_broadcasts = 1
net.ipv4.tcp_syncookies = 1
SYSEOF
sudo sysctl --system || true

echo "[4/6] Setting safe secure umask..."
if ! grep -q 'umask 027' /etc/profile; then
  echo 'umask 027' | sudo tee -a /etc/profile >/dev/null
fi

echo "[5/6] Securing shared memory..."
if ! grep -q '/dev/shm' /etc/fstab; then
  echo 'tmpfs /dev/shm tmpfs defaults,noexec,nosuid,nodev 0 0' | sudo tee -a /etc/fstab >/dev/null || true
fi
sudo mount -o remount,noexec,nosuid,nodev /dev/shm 2>/dev/null || true

echo "[6/6] Checking system status..."
uptime
sudo systemctl is-active ssh || sudo systemctl is-active sshd
sudo systemctl is-active fail2ban
