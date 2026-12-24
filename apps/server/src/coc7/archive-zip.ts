// A streaming STORE-only ZIP writer. The existing fflate writer can read ZIP64 but writes
// 32-bit offsets and 16-bit entry counts. A long game with photos can exceed either limit.
// Keep just the central directory; never queue image data while waiting for the reader.
const max16 = 0xffff;
const max32 = 0xffffffff;

function uint64(value: number) {
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64LE(BigInt(value));
  return bytes;
}

// ZIP64 extra fields contain only those values whose corresponding field is saturated.
function extra(size: number, offset = 0) {
  const values = [];
  if (size >= max32) values.push(uint64(size), uint64(size));
  if (offset >= max32) values.push(uint64(offset));
  if (!values.length) return Buffer.alloc(0);
  return Buffer.concat([Buffer.from([1, 0, values.length * 8, 0]), ...values]);
}

export class ArchiveZip {
  private offset = 0;
  private directory: Buffer[] = [];

  /** The caller emits exactly `size` bytes immediately after this header. */
  entry(path: string, size: number, crc: number) {
    const name = Buffer.from(path);
    const localExtra = extra(size);
    const directoryExtra = extra(size, this.offset);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(directoryExtra.length ? 45 : 20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8, no data descriptor
    local.writeUInt16LE(0x21, 12); // 1980-01-01, earliest DOS date
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(Math.min(size, max32), 18);
    local.writeUInt32LE(Math.min(size, max32), 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(localExtra.length, 28);

    const record = Buffer.alloc(46);
    record.writeUInt32LE(0x02014b50);
    record.writeUInt16LE(45, 4);
    local.copy(record, 6, 4, 28);
    record.writeUInt16LE(directoryExtra.length, 30);
    record.writeUInt32LE(Math.min(this.offset, max32), 42);
    this.directory.push(Buffer.concat([record, name, directoryExtra]));
    const header = Buffer.concat([local, name, localExtra]);
    this.offset += header.length + size;
    return header;
  }

  *finish() {
    const count = this.directory.length;
    const size = this.directory.reduce((sum, record) => sum + record.length, 0);
    yield* this.directory;
    if (count >= max16 || size >= max32 || this.offset >= max32) {
      const end = Buffer.alloc(56);
      end.writeUInt32LE(0x06064b50);
      end.writeBigUInt64LE(44n, 4);
      end.writeUInt16LE(45, 12);
      end.writeUInt16LE(45, 14);
      end.writeBigUInt64LE(BigInt(count), 24);
      end.writeBigUInt64LE(BigInt(count), 32);
      end.writeBigUInt64LE(BigInt(size), 40);
      end.writeBigUInt64LE(BigInt(this.offset), 48);
      yield end;
      const locator = Buffer.alloc(20);
      locator.writeUInt32LE(0x07064b50);
      locator.writeBigUInt64LE(BigInt(this.offset + size), 8);
      locator.writeUInt32LE(1, 16);
      yield locator;
    }
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50);
    end.writeUInt16LE(Math.min(count, max16), 8);
    end.writeUInt16LE(Math.min(count, max16), 10);
    end.writeUInt32LE(Math.min(size, max32), 12);
    end.writeUInt32LE(Math.min(this.offset, max32), 16);
    yield end;
  }
}
