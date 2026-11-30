use serde::Serialize;
use std::io;

#[cfg(target_os = "linux")]
#[path = "host_metrics_linux.rs"]
mod platform;

#[cfg(all(test, not(target_os = "linux")))]
#[path = "host_metrics_linux.rs"]
mod linux_tests;
#[cfg(target_os = "macos")]
#[path = "host_metrics_macos.rs"]
mod platform;
#[cfg(target_os = "windows")]
#[path = "host_metrics_windows.rs"]
mod platform;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Disk {
    pub id: String,
    pub mount_points: Vec<String>,
    pub total_bytes: u64,
    pub available_bytes: u64,
    pub busy_millis: Option<u64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Network {
    pub id: String,
    pub received_bytes: u64,
    pub transmitted_bytes: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Snapshot {
    version: u32,
    sampled_at: u64,
    boot_time: u64,
    disks: Option<Vec<Disk>>,
    network: Option<Vec<Network>>,
}

pub(super) fn write_snapshot(writer: &mut impl io::Write) -> io::Result<()> {
    let network = platform::network().filter(|items| !items.is_empty() && items.len() <= 128);
    let sampled_at = super::unix_time_ms();
    let disks = platform::disks().filter(|items| items.len() <= 256);
    super::write_event(
        writer,
        &Snapshot {
            version: 1,
            sampled_at,
            boot_time: sysinfo::System::boot_time(),
            disks,
            network,
        },
    )
}

#[cfg(target_os = "windows")]
fn mounted_disks(busy: impl Fn(&sysinfo::Disk) -> Option<u64>) -> Vec<Disk> {
    let disks = sysinfo::Disks::new_with_refreshed_list_specifics(
        sysinfo::DiskRefreshKind::nothing().with_storage(),
    );
    let mut result = std::collections::BTreeMap::<String, Disk>::new();
    for disk in disks.list() {
        let mount = disk.mount_point().to_string_lossy().into_owned();
        let id = platform::disk_id(disk);
        let entry = result.entry(id.clone()).or_insert_with(|| Disk {
            id,
            mount_points: Vec::new(),
            total_bytes: disk.total_space(),
            available_bytes: disk.available_space(),
            busy_millis: busy(disk),
        });
        if !entry.mount_points.contains(&mount) {
            entry.mount_points.push(mount);
        }
    }
    result.into_values().collect()
}
