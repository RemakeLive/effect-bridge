// Runs as an example inside the isolated, pinned ttl-live-events checkout.
// No signing, accounts, network clients or gift purchases.
use prost::Message;
use ttl_live_events::{decode_event_envelope, method, JsonMode};
use ttl_live_proto::{messages::WebcastGiftMessage, webcast::model::Gift};

fn emit(payload: &[u8]) {
    let envelope = decode_event_envelope(method::GIFT, 0, false, payload);
    println!(
        "{}",
        envelope
            .to_json(JsonMode::Normalized)
            .expect("normalized gift")
    );
}

fn main() {
    // The first fixture carries the actual Rose ID but no type. The second is unknown.
    emit(include_bytes!("../../../fixtures/events/gift.pb"));
    emit(include_bytes!("../../../fixtures/events/deep-gift.pb"));
    // Round-trip the catalog fields through the upstream decoder without a LIVE.
    for record in std::env::args().skip(1) {
        let fields: Vec<_> = record.splitn(6, '|').collect();
        let id = fields[0].parse().unwrap();
        let packet = WebcastGiftMessage {
            gift_id: id,
            gift: Some(Gift {
                id,
                r#type: fields[1].parse().unwrap(),
                primary_effect_id: fields[2].parse().unwrap(),
                duration: fields[3].parse().unwrap(),
                diamond_count: fields[4].parse().unwrap(),
                name: fields[5].to_owned(),
                ..Default::default()
            }),
            ..Default::default()
        };
        emit(&packet.encode_to_vec());
    }
}
