from threatcity.ipaddr import int_to_ipv4, ipv4_to_int, normalise_ipv4


def test_dshield_zero_padding_is_removed():
    assert normalise_ipv4("045.148.010.240") == "45.148.10.240"


def test_rejects_bad_addresses():
    assert normalise_ipv4("300.1.1.1") is None
    assert normalise_ipv4("not-an-ip") is None
    assert normalise_ipv4("1.2.3") is None


def test_int_round_trip():
    assert int_to_ipv4(ipv4_to_int("196.25.1.1")) == "196.25.1.1"
