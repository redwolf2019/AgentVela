use super::{Disk, Network};
use windows::Win32::Foundation::{CloseHandle, ERROR_NO_MORE_FILES, HANDLE};
use windows::Win32::NetworkManagement::IpHelper::{FreeMibTable, GetIfTable2, MIB_IF_TABLE2};
use windows::Win32::NetworkManagement::Ndis::IfOperStatusUp;
use windows::Win32::Storage::FileSystem::{
    BusTypeFileBackedVirtual, BusTypeSpaces, BusTypeUnknown, BusTypeVirtual, CreateFileW,
    FILE_ATTRIBUTE_NORMAL, FILE_SHARE_READ, FILE_SHARE_WRITE, FindFirstVolumeW, FindNextVolumeW,
    FindVolumeClose, GetDriveTypeW, GetVolumeNameForVolumeMountPointW,
    GetVolumePathNamesForVolumeNameW, OPEN_EXISTING,
};
use windows::Win32::System::IO::DeviceIoControl;
use windows::Win32::System::Ioctl::{
    IOCTL_STORAGE_QUERY_PROPERTY, PropertyStandardQuery, STORAGE_DEVICE_DESCRIPTOR,
    STORAGE_PROPERTY_QUERY, StorageDeviceProperty,
};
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

fn volume_handle(volume: &str) -> Option<HANDLE> {
    if !volume.starts_with("\\\\?\\Volume{") {
        return None;
    }
    let path = volume
        .trim_end_matches('\\')
        .encode_utf16()
        .chain(Some(0))
        .collect::<Vec<_>>();
    unsafe {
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
    .ok()
}

fn storage_descriptor(volume: &str) -> Option<STORAGE_DEVICE_DESCRIPTOR> {
    let handle = volume_handle(volume)?;
    let query = STORAGE_PROPERTY_QUERY {
        PropertyId: StorageDeviceProperty,
        QueryType: PropertyStandardQuery,
        ..Default::default()
    };
    let mut buffer = [0u64; 512];
    let mut returned = 0;
    let result = unsafe {
        DeviceIoControl(
            handle,
            IOCTL_STORAGE_QUERY_PROPERTY,
            Some((&raw const query).cast()),
            size_of::<STORAGE_PROPERTY_QUERY>() as u32,
            Some(buffer.as_mut_ptr().cast()),
            size_of_val(&buffer) as u32,
            Some(&raw mut returned),
            None,
        )
    };
    let closed = unsafe { CloseHandle(handle) };
    result.ok()?;
    closed.ok()?;
    if returned < size_of::<STORAGE_DEVICE_DESCRIPTOR>() as u32 {
        return None;
    }
    Some(unsafe { buffer.as_ptr().cast::<STORAGE_DEVICE_DESCRIPTOR>().read() })
}

pub(super) fn local_mount(mount: &str) -> bool {
    let path = mount.encode_utf16().chain(Some(0)).collect::<Vec<_>>();
    matches!(unsafe { GetDriveTypeW(PCWSTR(path.as_ptr())) }, 2 | 3)
}

fn keep_disk(disk: &mut Disk) -> bool {
    let Some(data) = storage_descriptor(&disk.id) else {
        return true;
    };
    if data.BusType == BusTypeVirtual || data.BusType == BusTypeFileBackedVirtual {
        return false;
    }
    disk.can_aggregate = data.BusType != BusTypeSpaces && data.BusType != BusTypeUnknown;
    true
}

fn volume_paths(name: &[u16]) -> Option<Vec<String>> {
    let mut buffer = [0u16; 32768];
    let mut length = 0;
    unsafe {
        GetVolumePathNamesForVolumeNameW(PCWSTR(name.as_ptr()), Some(&mut buffer), &raw mut length)
    }
    .ok()?;
    if length as usize > buffer.len() {
        return None;
    }
    Some(
        buffer[..length as usize]
            .split(|&c| c == 0)
            .filter(|path| !path.is_empty())
            .map(String::from_utf16_lossy)
            .collect(),
    )
}

fn read_volumes(handle: HANDLE, name: &mut [u16]) -> Option<Vec<Disk>> {
    let mut disks = Vec::new();
    loop {
        let paths = volume_paths(name)?;
        let end = name.iter().position(|&c| c == 0)?;
        let id = String::from_utf16_lossy(&name[..end]);
        if !paths.is_empty() {
            let kind = unsafe { GetDriveTypeW(PCWSTR(name.as_ptr())) };
            if kind == 0 || kind == 1 {
                return None;
            }
            if kind == 2 || kind == 3 {
                disks.push(Disk {
                    id,
                    mount_points: paths,
                    total_bytes: 0,
                    available_bytes: 0,
                    device: String::new(),
                    can_aggregate: false,
                });
            }
        }
        match unsafe { FindNextVolumeW(handle, name) } {
            Ok(()) => {}
            Err(error)
                if error.code() == windows::core::HRESULT::from_win32(ERROR_NO_MORE_FILES.0) =>
            {
                break;
            }
            Err(_) => return None,
        }
    }
    Some(disks)
}

fn volume_inventory() -> Option<Vec<Disk>> {
    let mut name = [0u16; 256];
    let handle = unsafe { FindFirstVolumeW(&mut name) }.ok()?;
    let result = read_volumes(handle, &mut name);
    unsafe { FindVolumeClose(handle) }.ok()?;
    result
}

pub(super) fn disks() -> Option<Vec<Disk>> {
    let mut disks = super::mounted_disks();
    let complete = if let Some(inventory) = volume_inventory() {
        super::merge_mount_inventory(&mut disks, inventory);
        true
    } else {
        false
    };
    disks.retain_mut(keep_disk);
    if !complete {
        for disk in &mut disks {
            disk.can_aggregate = false;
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
