package stirling.software.common.aop;

import java.beans.PropertyDescriptor;
import java.util.Arrays;
import java.util.List;
import java.util.function.UnaryOperator;

import org.springframework.beans.BeanWrapper;
import org.springframework.beans.PropertyAccessorFactory;
import org.springframework.core.ResolvableType;
import org.springframework.web.multipart.MultipartFile;

import lombok.experimental.UtilityClass;

/** Finds the uploads held by a request object, whatever the fields are called. */
@UtilityClass
class UploadFields {

    /** Swaps every upload in {@code request} for what {@code replacement} returns for it. */
    void replaceAll(Object request, UnaryOperator<MultipartFile> replacement) {
        BeanWrapper bean = PropertyAccessorFactory.forBeanPropertyAccess(request);
        for (PropertyDescriptor property : bean.getPropertyDescriptors()) {
            if (!holdsUploads(property)) {
                continue;
            }
            Object value = bean.getPropertyValue(property.getName());
            if (value != null) {
                bean.setPropertyValue(property.getName(), replace(value, replacement));
            }
        }
    }

    private boolean holdsUploads(PropertyDescriptor property) {
        if (property.getReadMethod() == null || property.getWriteMethod() == null) {
            return false;
        }
        Class<?> type = property.getPropertyType();
        if (type == MultipartFile.class || type == MultipartFile[].class) {
            return true;
        }
        return type == List.class
                && ResolvableType.forMethodReturnType(property.getReadMethod()).resolveGeneric()
                        == MultipartFile.class;
    }

    private Object replace(Object value, UnaryOperator<MultipartFile> replacement) {
        if (value instanceof MultipartFile file) {
            return replacement.apply(file);
        }
        if (value instanceof MultipartFile[] files) {
            return Arrays.stream(files).map(replacement).toArray(MultipartFile[]::new);
        }
        return ((List<?>) value).stream().map(MultipartFile.class::cast).map(replacement).toList();
    }
}
