package stirling.software.common.security;

/** Loads a user by name for authentication. */
public interface UserDetailsService {
    UserDetails loadUserByUsername(String username) throws UsernameNotFoundException;
}
