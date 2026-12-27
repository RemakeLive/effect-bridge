// Runs as an example inside the isolated, pinned ttl-live-events checkout.
// No signing, accounts, network clients or gift purchases.
use prost::Message;
use std::io::{self, Read};
use ttl_live_events::{decode_event_envelope, method, JsonMode};
use ttl_live_proto::webcast::model::gift::model::GiftColorInfo;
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
    // Parse the offline catalog through the discovery API before constructing
    // protobuf messages. Its JSON exposes camelCase fields for SDK clients.
    let mut raw = String::new();
    io::stdin().read_to_string(&mut raw).unwrap();
    let gifts = ttl_sign_core::parse_gift_list(&raw).expect("successful gift catalog");
    println!("{}", serde_json::to_string(&gifts).unwrap());

    // The first fixture carries the actual Rose ID but no type. The second is unknown.
    emit(include_bytes!("../../../fixtures/events/gift.pb"));
    emit(include_bytes!("../../../fixtures/events/deep-gift.pb"));
    // Round-trip the catalog fields through the upstream decoder without a LIVE.
    // Colors are side data from the verified snapshot. Discovery in #28
    // supplies the base ID and duration, not the color options.
    let input: serde_json::Value = serde_json::from_str(&raw).unwrap();
    let colors = input["colors"].as_array().unwrap();
    for gift in gifts {
        let id = i64::try_from(gift.id).unwrap();
        let options: Vec<_> = colors
            .iter()
            .filter(|row| row["giftId"].as_str().unwrap().parse::<i64>().unwrap() == id)
            .map(|row| GiftColorInfo {
                color_id: row["colorId"].as_str().unwrap().parse().unwrap(),
                color_effect_id: row["effectId"].as_str().unwrap().parse().unwrap(),
                ..Default::default()
            })
            .collect();
        let mut packet = WebcastGiftMessage {
            gift_id: id,
            gift: Some(Gift {
                id,
                r#type: i32::try_from(gift.gift_type).unwrap(),
                primary_effect_id: gift.primary_effect_id.expect("effect ID").parse().unwrap(),
                duration: i32::try_from(gift.duration.expect("duration")).unwrap(),
                diamond_count: i32::try_from(gift.diamond_count).unwrap(),
                name: gift.name,
                ..Default::default()
            }),
            ..Default::default()
        };
        emit(&packet.encode_to_vec());
        if !options.is_empty() {
            packet.gift.as_mut().unwrap().color_infos = options.clone();
            for option in options {
                packet.color_id = option.color_id;
                emit(&packet.encode_to_vec());
            }
        }
    }
}
