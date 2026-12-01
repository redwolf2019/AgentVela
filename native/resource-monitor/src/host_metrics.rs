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
    pub device: String,
    pub can_aggregate: bool,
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
            version: 2,
            sampled_at,
            boot_time: sysinfo::System::boot_time(),
            disks,
            network,
        },
    )
}

#[cfg(target_os = "windows")]
fn mounted_disks() -> Vec<Disk> {
    let mut disks =
        sysinfo::Disks::new_with_refreshed_list_specifics(sysinfo::DiskRefreshKind::nothing());
    let mut result = std::collections::BTreeMap::<String, Disk>::new();
    for disk in disks.list_mut() {
        let mount = disk.mount_point().to_string_lossy().into_owned();
        if !platform::local_mount(&mount) {
            continue;
        }
        disk.refresh_specifics(sysinfo::DiskRefreshKind::nothing().with_storage());
        let id = platform::disk_id(disk);
        let entry = result.entry(id.clone()).or_insert_with(|| Disk {
            id,
            mount_points: Vec::new(),
            total_bytes: disk.total_space(),
            available_bytes: disk.available_space(),
            device: String::new(),
            can_aggregate: false,
        });
        if !entry.mount_points.contains(&mount) {
            entry.mount_points.push(mount);
        }
    }
    result.into_values().collect()
}

#[cfg(any(test, target_os = "windows"))]
fn merge_mount_inventory(disks: &mut Vec<Disk>, inventory: Vec<Disk>) {
    for disk in inventory {
        if let Some(known) = disks.iter_mut().find(|known| known.id == disk.id) {
            for mount in disk.mount_points {
                if !known.mount_points.contains(&mount) {
                    known.mount_points.push(mount);
                }
            }
        } else {
            disks.push(disk);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn retains_unreadable_directory_mounts_and_merges_aliases() {
        let disk = |id: &str, mount: &str, total| Disk {
            id: id.into(),
            mount_points: vec![mount.into()],
            total_bytes: total,
            available_bytes: 0,
            device: String::new(),
            can_aggregate: total > 0,
        };
        let mut known = vec![disk("root", "C:\\", 100)];
        merge_mount_inventory(
            &mut known,
            vec![disk("root", "C:\\alias", 0), disk("locked", "C:\\data", 0)],
        );
        assert_eq!(known.len(), 2);
        assert_eq!(known[0].total_bytes, 100);
        assert_eq!(known[0].mount_points, ["C:\\", "C:\\alias"]);
        assert_eq!(known[1].mount_points, ["C:\\data"]);
        assert_eq!(known[1].total_bytes, 0);
        assert!(!known[1].can_aggregate);
    }
}
