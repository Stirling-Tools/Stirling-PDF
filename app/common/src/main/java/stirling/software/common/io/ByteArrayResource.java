package stirling.software.common.io;

import java.io.ByteArrayInputStream;
import java.io.InputStream;

public class ByteArrayResource implements Resource {

    private final byte[] byteArray;
    private final String description;

    public ByteArrayResource(byte[] byteArray) {
        this(byteArray, "byte array");
    }

    public ByteArrayResource(byte[] byteArray, String description) {
        this.byteArray = byteArray == null ? new byte[0] : byteArray;
        this.description = description;
    }

    public final byte[] getByteArray() {
        return byteArray;
    }

    @Override
    public InputStream getInputStream() {
        return new ByteArrayInputStream(byteArray);
    }

    @Override
    public boolean exists() {
        return true;
    }

    @Override
    public String getFilename() {
        return null;
    }

    @Override
    public String getDescription() {
        return "Byte array resource [" + description + "]";
    }

    @Override
    public long contentLength() {
        return byteArray.length;
    }

    @Override
    public byte[] getContentAsByteArray() {
        return byteArray;
    }
}
