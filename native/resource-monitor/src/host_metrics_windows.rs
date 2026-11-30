use super::{Disk, Network};
use windows::Win32::Foundation::CloseHandle;
use windows::Win32::NetworkManagement::IpHelper::{FreeMibTable, GetIfTable2, MIB_IF_TABLE2};
use windows::Win32::NetworkManagement::Ndis::IfOperStatusUp;
use windows::Win32::Storage::FileSystem::{
    CreateFileW, FILE_ATTRIBUTE_NORMAL, FILE_SHARE_READ, FILE_SHARE_WRITE, GetDriveTypeW,
    GetLogicalDrives, GetVolumeNameForVolumeMountPointW, OPEN_EXISTING,
};
use windows::Win32::System::IO::DeviceIoControl;
use windows::Win32::System::Ioctl::{DISK_PERFORMANCE, IOCTL_DISK_PERFORMANCE};
use windows::core::PCWSTR;

pub(super) fn disk_id(disk: &sysinfo::Disk) -> String {
    let mount = disk.mount_point().to_string_lossy();
    let path = mount.encode_utf16().chain(Some(0)).collect::<Vec<_>>();
    let mut name = [0u16; 256];
    if unsafe { GetVolumeNameForVolumeMountPointW(PCWSTR(path.as_ptr()), &mut name) }.is_ok() {
        let end = name.iter().position(|&c| c == 0).unwrap_or(name.len());
        return String::from_utf16_lossy(&name[..end]);
    }
    mount.to_uppercase()
}

fn busy_millis(disk: &sysinfo::Disk) -> Option<u64> {
    let volume = disk_id(disk);
    if !volume.starts_with("\\\\?\\Volume{") {
        return None;
    }
    let path = volume
        .trim_end_matches('\\')
        .encode_utf16()
        .chain(Some(0))
        .collect::<Vec<_>>();
    let handle = unsafe {
        CreateFileW(
            PCWSTR(path.as_ptr()),
            0,
            FILE_SHARE_READ | FILE_SHARE_WRITE,
            None,
            OPEN_EXISTING,
            FILE_ATTRIBUTE_NORMAL,
            None,
        )
    }
    .ok()?;
    let mut data = DISK_PERFORMANCE::default();
    let mut returned = 0;
    let result = unsafe {
        DeviceIoControl(
            handle,
            IOCTL_DISK_PERFORMANCE,
            None,
            0,
            Some((&raw mut data).cast()),
            size_of::<DISK_PERFORMANCE>() as u32,
            Some(&raw mut returned),
            None,
        )
    };
    let closed = unsafe { CloseHandle(handle) };
    result.ok()?;
    closed.ok()?;
    if returned < size_of::<DISK_PERFORMANCE>() as u32 {
        return None;
    }
    u64::try_from(data.QueryTime.checked_sub(data.IdleTime)? / 10_000).ok()
}

pub(super) fn disks() -> Option<Vec<Disk>> {
    let mut disks = super::mounted_disks(busy_millis);
    let mask = unsafe { GetLogicalDrives() };
    if mask == 0 {
        return None;
    }
    for index in 0..26u8 {
        if mask & (1 << index) == 0 {
            continue;
        }
        let mount = format!("{}:\\", char::from(b'A' + index));
        let path = mount.encode_utf16().chain(Some(0)).collect::<Vec<_>>();
        const DRIVE_REMOTE: u32 = 4;
        if unsafe { GetDriveTypeW(PCWSTR(path.as_ptr())) } != DRIVE_REMOTE {
            continue;
        }
        if !disks.iter().any(|disk| disk.mount_points.contains(&mount)) {
            disks.push(Disk {
                id: mount.clone(),
                mount_points: vec![mount],
                total_bytes: 0,
                available_bytes: 0,
                busy_millis: None,
            });
        }
    }
    Some(disks)
}

pub(super) fn network() -> Option<Vec<Network>> {
    let mut table: *mut MIB_IF_TABLE2 = std::ptr::null_mut();
    unsafe { GetIfTable2(&raw mut table) }.ok().ok()?;
    if table.is_null() {
        return None;
    }
    let mut result = Vec::new();
    // GetIfTable2 owns the trailing array until FreeMibTable, after this bounded walk.
    unsafe {
        for index in 0..(*table).NumEntries {
            let row = &*(*table).Table.as_ptr().add(index as usize);
            const HARDWARE_INTERFACE: u8 = 1;
            if row.InterfaceAndOperStatusFlags._bitfield & HARDWARE_INTERFACE == 0
                || row.OperStatus != IfOperStatusUp
            {
                continue;
            }
            result.push(Network {
                id: format!("{}:{:?}", row.InterfaceIndex, row.InterfaceGuid),
                received_bytes: row.InOctets,
                transmitted_bytes: row.OutOctets,
            });
        }
        FreeMibTable(table.cast());
    }
    Some(result)
}
