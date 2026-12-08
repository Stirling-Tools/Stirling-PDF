package stirling.software.proprietary.data;

/** Lets an entity with an assigned id tell {@code save} whether to insert or merge. */
public interface Persistable<ID> {
    ID getId();

    boolean isNew();
}
